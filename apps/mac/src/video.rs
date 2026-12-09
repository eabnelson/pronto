//! Native macOS BGRA `AVPlayer` inline video driver (`AVPlayer` + `AVPlayerItemVideoOutput` →
//! `rune::NativeSurface`).
//!
//! Requesting `kCVPixelFormatType_32BGRA` from `AVPlayerItemVideoOutput` delegates color
//! matrix conversion and HDR tone-mapping (BT.601, BT.709, BT.2020, unspecified matrix `#2`,
//! HLG/PQ) to Apple's hardware `AVFoundation` / `VideoToolbox` pipeline on the very first load,
//! avoiding fail-and-retry double buffering and allowing feed preloading before Play is clicked.

#![allow(unsafe_code)]

#[cfg(target_os = "macos")]
pub fn install_mac_video() {
    use std::ptr::{self, NonNull};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::{Arc, Mutex, OnceLock, Weak};

    use block2::RcBlock;
    use feed_ui::video::{NativeVideoPlayer, VideoState, register_native_backend};
    use objc2::encode::{Encode, Encoding, RefEncode};
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Bool};
    use objc2::{msg_send, sel};
    use objc2_foundation::{NSOperationQueue, NSString, NSURL};
    use rune::native_surface::{ByteFrame, ColorInfo, Format};
    use rune::{NativeSurface, Waker};

    #[link(name = "AVFoundation", kind = "framework")]
    unsafe extern "C" {}

    #[link(name = "CoreMedia", kind = "framework")]
    unsafe extern "C" {
        fn CMTimeMakeWithSeconds(seconds: f64, preferred_timescale: i32) -> CMTime;
        fn CMTimeGetSeconds(time: CMTime) -> f64;
    }

    #[repr(C)]
    struct CVBuffer {
        _private: [u8; 0],
    }

    // SAFETY: Matches CoreVideo's opaque `struct __CVBuffer` Objective-C type encoding `^{__CVBuffer=}`.
    unsafe impl RefEncode for CVBuffer {
        const ENCODING_REF: Encoding = Encoding::Pointer(&Encoding::Struct("__CVBuffer", &[]));
    }

    #[link(name = "CoreVideo", kind = "framework")]
    unsafe extern "C" {
        static kCVPixelBufferPixelFormatTypeKey: *mut AnyObject;
        fn CVPixelBufferLockBaseAddress(pixel_buffer: *mut CVBuffer, lock_flags: u64) -> i32;
        fn CVPixelBufferUnlockBaseAddress(pixel_buffer: *mut CVBuffer, unlock_flags: u64) -> i32;
        fn CVPixelBufferGetWidth(pixel_buffer: *mut CVBuffer) -> usize;
        fn CVPixelBufferGetHeight(pixel_buffer: *mut CVBuffer) -> usize;
        fn CVPixelBufferGetBytesPerRow(pixel_buffer: *mut CVBuffer) -> usize;
        fn CVPixelBufferGetBaseAddress(pixel_buffer: *mut CVBuffer) -> *const u8;
        fn CVPixelBufferRelease(pixel_buffer: *mut CVBuffer);
    }

    #[link(name = "QuartzCore", kind = "framework")]
    unsafe extern "C" {
        fn CACurrentMediaTime() -> f64;
    }

    #[link(name = "Foundation", kind = "framework")]
    unsafe extern "C" {
        static NSRunLoopCommonModes: *mut AnyObject;
    }

    #[repr(C)]
    #[derive(Clone, Copy, Debug)]
    struct CMTime {
        value: i64,
        timescale: i32,
        flags: u32,
        epoch: i64,
    }

    // SAFETY: `CMTime` matches CoreMedia's C struct layout on 64-bit Apple targets.
    unsafe impl Encode for CMTime {
        const ENCODING: Encoding = Encoding::Struct(
            "?",
            &[i64::ENCODING, i32::ENCODING, u32::ENCODING, i64::ENCODING],
        );
    }

    // SAFETY: Pointer encoding matches `CMTime *`.
    unsafe impl RefEncode for CMTime {
        const ENCODING_REF: Encoding = Encoding::Pointer(&Self::ENCODING);
    }

    #[repr(C)]
    #[derive(Clone, Copy, Debug)]
    struct CGSize {
        width: f64,
        height: f64,
    }

    // SAFETY: `CGSize` matches CoreGraphics' C struct layout on 64-bit Apple targets.
    unsafe impl Encode for CGSize {
        const ENCODING: Encoding = Encoding::Struct("CGSize", &[f64::ENCODING, f64::ENCODING]);
    }

    #[repr(C)]
    #[derive(Clone, Copy, Debug)]
    struct CGAffineTransform {
        a: f64,
        b: f64,
        c: f64,
        d: f64,
        tx: f64,
        ty: f64,
    }

    // SAFETY: `CGAffineTransform` matches CoreGraphics' C struct layout on 64-bit Apple targets.
    unsafe impl Encode for CGAffineTransform {
        const ENCODING: Encoding = Encoding::Struct(
            "CGAffineTransform",
            &[
                f64::ENCODING,
                f64::ENCODING,
                f64::ENCODING,
                f64::ENCODING,
                f64::ENCODING,
                f64::ENCODING,
            ],
        );
    }

    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    enum Rotation {
        R0,
        R90,
        R180,
        R270,
    }

    impl Rotation {
        fn from_transform(t: CGAffineTransform) -> Self {
            let a = t.a.round() as i32;
            let b = t.b.round() as i32;
            let c = t.c.round() as i32;
            let d = t.d.round() as i32;
            match (a, b, c, d) {
                (0, 1, -1, 0) => Self::R90,
                (-1, 0, 0, -1) => Self::R180,
                (0, -1, 1, 0) => Self::R270,
                _ => Self::R0,
            }
        }
    }

    struct AvHandles {
        player: Retained<AnyObject>,
        item: Retained<AnyObject>,
        output: Retained<AnyObject>,
        rotation: Rotation,
        rotation_read: bool,
        last_item_time_bits: u64,
    }

    // SAFETY: `AvHandles` is only created, mutated, and dropped on AppKit's main thread.
    unsafe impl Send for AvHandles {}

    struct SharedState {
        url: String,
        bearer: Option<String>,
        state: VideoState,
        want_play: bool,
        muted: bool,
        looping: bool,
        time: f64,
        pending_seek: Option<f64>,
        duration: Option<f64>,
        natural_size: Option<(u32, u32)>,
        waker: Option<Waker>,
        handles: Option<AvHandles>,
        initializing: bool,
    }

    struct MacVideoPlayer {
        surface: NativeSurface,
        inner: Mutex<SharedState>,
        frame_seq: AtomicU64,
    }

    // SAFETY: `NativeSurface` and `Mutex<SharedState>` are thread-safe; ObjC calls run on main queue.
    unsafe impl Send for MacVideoPlayer {}
    unsafe impl Sync for MacVideoPlayer {}

    static REGISTRY: OnceLock<Mutex<Vec<Weak<MacVideoPlayer>>>> = OnceLock::new();
    static PUMP_STARTED: OnceLock<()> = OnceLock::new();

    fn registry() -> &'static Mutex<Vec<Weak<MacVideoPlayer>>> {
        REGISTRY.get_or_init(|| Mutex::new(Vec::new()))
    }

    fn run_on_main(f: impl FnOnce() + Send + 'static) {
        let slot = Mutex::new(Some(f));
        let block = RcBlock::new(move || {
            if let Ok(mut guard) = slot.lock()
                && let Some(cb) = guard.take()
            {
                cb();
            }
        });
        // SAFETY: `NSOperationQueue::mainQueue` executes blocks on AppKit's main thread.
        unsafe {
            let main_queue = NSOperationQueue::mainQueue();
            main_queue.addOperationWithBlock(&block);
        }
    }

    fn ensure_pump_started() {
        PUMP_STARTED.get_or_init(|| {
            run_on_main(|| {
                // SAFETY: installs a repeating 60Hz `NSTimer` on `mainRunLoop` in common modes so
                // fallback video playback stays smooth even while scrolling or opening menus.
                unsafe {
                    let Some(timer_cls) = AnyClass::get(c"NSTimer") else {
                        return;
                    };
                    let Some(rl_cls) = AnyClass::get(c"NSRunLoop") else {
                        return;
                    };
                    let block = RcBlock::new(|_timer: NonNull<AnyObject>| {
                        pump_all_on_main();
                    });
                    let timer: *mut AnyObject = msg_send![
                        timer_cls,
                        timerWithTimeInterval: 1.0f64 / 60.0f64,
                        repeats: Bool::YES,
                        block: &*block
                    ];
                    if timer.is_null() {
                        return;
                    }
                    let main_rl: *mut AnyObject = msg_send![rl_cls, mainRunLoop];
                    if !main_rl.is_null() {
                        let _: () = msg_send![
                            main_rl,
                            addTimer: timer,
                            forMode: NSRunLoopCommonModes
                        ];
                    }
                }
            });
        });
    }

    fn cm_zero() -> CMTime {
        CMTime {
            value: 0,
            timescale: 600,
            flags: 1, // kCMTimeFlags_Valid
            epoch: 0,
        }
    }

    fn copy_bgra_upright(buf: *mut CVBuffer, rotation: Rotation) -> Option<ByteFrame> {
        // SAFETY: `buf` is a live `32BGRA` `CVPixelBufferRef` locked read-only during copy.
        unsafe {
            if CVPixelBufferLockBaseAddress(buf, 1) != 0 {
                return None;
            }
            let src_w = CVPixelBufferGetWidth(buf);
            let src_h = CVPixelBufferGetHeight(buf);
            let stride = CVPixelBufferGetBytesPerRow(buf);
            let ptr = CVPixelBufferGetBaseAddress(buf);

            let frame = if ptr.is_null() || src_w == 0 || src_h == 0 || stride < src_w * 4 {
                None
            } else {
                let src = std::slice::from_raw_parts(ptr, stride * src_h);
                let (dst_w, dst_h) = match rotation {
                    Rotation::R0 | Rotation::R180 => (src_w, src_h),
                    Rotation::R90 | Rotation::R270 => (src_h, src_w),
                };
                let mut out = vec![0u8; dst_w * dst_h * 4];
                match rotation {
                    Rotation::R0 => {
                        let row_bytes = dst_w * 4;
                        if stride == row_bytes {
                            out.copy_from_slice(&src[..src_h * row_bytes]);
                        } else {
                            for r in 0..src_h {
                                out[r * row_bytes..(r + 1) * row_bytes]
                                    .copy_from_slice(&src[r * stride..r * stride + row_bytes]);
                            }
                        }
                    }
                    Rotation::R180 => {
                        for r in 0..src_h {
                            let dr = src_h - 1 - r;
                            for c in 0..src_w {
                                let si = r * stride + c * 4;
                                let di = (dr * dst_w + (src_w - 1 - c)) * 4;
                                out[di..di + 4].copy_from_slice(&src[si..si + 4]);
                            }
                        }
                    }
                    Rotation::R90 => {
                        for r in 0..src_h {
                            let dc = src_h - 1 - r;
                            for c in 0..src_w {
                                let si = r * stride + c * 4;
                                let di = (c * dst_w + dc) * 4;
                                out[di..di + 4].copy_from_slice(&src[si..si + 4]);
                            }
                        }
                    }
                    Rotation::R270 => {
                        for r in 0..src_h {
                            for c in 0..src_w {
                                let dr = src_w - 1 - c;
                                let si = r * stride + c * 4;
                                let di = (dr * dst_w + r) * 4;
                                out[di..di + 4].copy_from_slice(&src[si..si + 4]);
                            }
                        }
                    }
                }
                Some(ByteFrame {
                    width: dst_w as u32,
                    height: dst_h as u32,
                    format: Format::Bgra,
                    color: ColorInfo::default(),
                    planes: [out, Vec::new()],
                })
            };
            CVPixelBufferUnlockBaseAddress(buf, 1);
            frame
        }
    }

    impl MacVideoPlayer {
        fn new(url: &str, bearer: Option<&str>) -> Arc<Self> {
            ensure_pump_started();
            let this = Arc::new(Self {
                surface: NativeSurface::new(),
                inner: Mutex::new(SharedState {
                    url: url.to_owned(),
                    bearer: bearer.map(str::to_owned),
                    state: VideoState::Loading,
                    want_play: false,
                    muted: true,
                    looping: true,
                    time: 0.0,
                    pending_seek: None,
                    duration: None,
                    natural_size: None,
                    waker: None,
                    handles: None,
                    initializing: false,
                }),
                frame_seq: AtomicU64::new(1),
            });
            if let Ok(mut reg) = registry().lock() {
                reg.push(Arc::downgrade(&this));
            }
            this
        }

        fn ensure_initialized(self: &Arc<Self>) {
            let should_init = {
                let Ok(mut st) = self.inner.lock() else {
                    return;
                };
                if st.handles.is_some() || st.initializing {
                    false
                } else {
                    st.initializing = true;
                    true
                }
            };
            if !should_init {
                return;
            }
            let weak = Arc::downgrade(self);
            run_on_main(move || {
                let Some(this) = weak.upgrade() else { return };
                this.init_on_main();
            });
        }

        fn init_on_main(&self) {
            let (url_str, bearer, want_play, muted, pending_seek) = {
                let Ok(mut st) = self.inner.lock() else { return };
                (
                    st.url.clone(),
                    st.bearer.clone(),
                    st.want_play,
                    st.muted,
                    st.pending_seek.take(),
                )
            };
            // SAFETY: constructs `AVURLAsset`, `AVPlayerItem`, `AVPlayerItemVideoOutput`, and
            // `AVPlayer` on AppKit's main thread.
            let built: Result<AvHandles, String> = unsafe {
                (|| {
                    let ns_url_str = NSString::from_str(&url_str);
                    let Some(ns_url) = NSURL::URLWithString(&ns_url_str) else {
                        return Err("Invalid video URL".to_owned());
                    };
                    let asset_cls =
                        AnyClass::get(c"AVURLAsset").ok_or("AVFoundation unavailable")?;
                    let options: *mut AnyObject = if let Some(token) = bearer.as_deref() {
                        let dict_cls = AnyClass::get(c"NSDictionary")
                            .ok_or("NSDictionary unavailable")?;
                        let auth_val = NSString::from_str(&format!("Bearer {token}"));
                        let auth_key = NSString::from_str("Authorization");
                        let headers: *mut AnyObject = msg_send![
                            dict_cls,
                            dictionaryWithObject: &*auth_val,
                            forKey: &*auth_key
                        ];
                        let opt_key = NSString::from_str("AVURLAssetHTTPHeaderFieldsKey");
                        msg_send![
                            dict_cls,
                            dictionaryWithObject: headers,
                            forKey: &*opt_key
                        ]
                    } else {
                        ptr::null_mut()
                    };
                    let asset_raw: *mut AnyObject = msg_send![
                        asset_cls,
                        URLAssetWithURL: &*ns_url,
                        options: options
                    ];
                    if asset_raw.is_null() {
                        return Err("Could not open video asset".to_owned());
                    }

                    let item_cls =
                        AnyClass::get(c"AVPlayerItem").ok_or("AVPlayerItem unavailable")?;
                    let item_raw: *mut AnyObject =
                        msg_send![item_cls, playerItemWithAsset: asset_raw];
                    let Some(item) = Retained::retain(item_raw) else {
                        return Err("Could not create AVPlayerItem".to_owned());
                    };

                    // Request `32BGRA` (`0x42475241`) so AVFoundation / VideoToolbox natively
                    // converts BT.2020 / HDR / unspecified YCbCr matrices into sRGB BGRA.
                    let dict_cls =
                        AnyClass::get(c"NSDictionary").ok_or("NSDictionary unavailable")?;
                    let num_cls = AnyClass::get(c"NSNumber").ok_or("NSNumber unavailable")?;
                    let fmt_num: *mut AnyObject =
                        msg_send![num_cls, numberWithUnsignedInt: 0x4247_5241u32];
                    let fmt_key = kCVPixelBufferPixelFormatTypeKey;
                    let attrs: *mut AnyObject = msg_send![
                        dict_cls,
                        dictionaryWithObject: fmt_num,
                        forKey: fmt_key
                    ];

                    let out_cls = AnyClass::get(c"AVPlayerItemVideoOutput")
                        .ok_or("AVPlayerItemVideoOutput unavailable")?;
                    let out_alloc: *mut AnyObject = msg_send![out_cls, alloc];
                    let out_raw: *mut AnyObject =
                        msg_send![out_alloc, initWithPixelBufferAttributes: attrs];
                    let Some(output) = Retained::from_raw(out_raw) else {
                        return Err("Could not create AVPlayerItemVideoOutput".to_owned());
                    };
                    let _: () = msg_send![&*output, setSuppressesPlayerRendering: Bool::YES];
                    let _: () = msg_send![&*item, addOutput: &*output];
                    let has_buf_dur: Bool = msg_send![
                        &*item,
                        respondsToSelector: sel!(setPreferredForwardBufferDuration:)
                    ];
                    if has_buf_dur.as_bool() {
                        // Keep initial buffering light (2s) so preloading and startup are fast.
                        let _: () = msg_send![&*item, setPreferredForwardBufferDuration: 2.0f64];
                    }

                    let player_cls =
                        AnyClass::get(c"AVPlayer").ok_or("AVPlayer unavailable")?;
                    let player_raw: *mut AnyObject =
                        msg_send![player_cls, playerWithPlayerItem: &*item];
                    let Some(player) = Retained::retain(player_raw) else {
                        return Err("Could not create AVPlayer".to_owned());
                    };
                    let _: () = msg_send![&*player, setMuted: Bool::new(muted)];
                    let has_stall: Bool = msg_send![
                        &*player,
                        respondsToSelector: sel!(setAutomaticallyWaitsToMinimizeStalling:)
                    ];
                    if has_stall.as_bool() {
                        // Start playback as soon as initial frames are decoded instead of waiting
                        // for AVFoundation's conservative stall-estimator over proxied Range requests.
                        let _: () =
                            msg_send![&*player, setAutomaticallyWaitsToMinimizeStalling: Bool::NO];
                    }
                    let has_action: Bool = msg_send![
                        &*player,
                        respondsToSelector: sel!(setActionAtItemEnd:)
                    ];
                    if has_action.as_bool() {
                        // AVPlayerActionAtItemEndPause = 1
                        let _: () = msg_send![&*player, setActionAtItemEnd: 1isize];
                    }
                    if let Some(secs) = pending_seek
                        && secs > 0.0
                    {
                        let target = CMTimeMakeWithSeconds(secs, 600);
                        let zero = cm_zero();
                        let _: () = msg_send![
                            &*player,
                            seekToTime: target,
                            toleranceBefore: zero,
                            toleranceAfter: zero
                        ];
                    }
                    if want_play {
                        let _: () = msg_send![&*player, play];
                    }
                    Ok(AvHandles {
                        player,
                        item,
                        output,
                        rotation: Rotation::R0,
                        rotation_read: false,
                        last_item_time_bits: u64::MAX,
                    })
                })()
            };

            let waker = {
                let Ok(mut st) = self.inner.lock() else { return };
                st.initializing = false;
                match built {
                    Ok(handles) => {
                        st.handles = Some(handles);
                    }
                    Err(msg) => {
                        st.state = VideoState::Failed(msg);
                    }
                }
                st.waker.clone()
            };
            if let Some(w) = waker {
                w();
            }
        }

        fn tick_on_main(&self) {
            let mut should_wake = false;
            let waker = {
                let Ok(mut st) = self.inner.lock() else { return };
                let looping = st.looping;
                let want_play = st.want_play;
                let mut next_state = st.state.clone();
                let mut next_time = st.time;
                let mut next_duration = st.duration;
                let mut next_size = st.natural_size;

                if let Some(h) = st.handles.as_mut() {
                    // SAFETY: `h.player`, `h.item`, and `h.output` are live main-thread AVFoundation objects.
                    unsafe {
                        let status: isize = msg_send![&*h.item, status];
                        if status == 2 {
                            let err_obj: *mut AnyObject = msg_send![&*h.item, error];
                            let err_msg = if !err_obj.is_null() {
                                let desc: *const NSString =
                                    msg_send![err_obj, localizedDescription];
                                if !desc.is_null() {
                                    (*desc).to_string()
                                } else {
                                    "Video failed to load".to_owned()
                                }
                            } else {
                                "Video failed to load".to_owned()
                            };
                            next_state = VideoState::Failed(err_msg);
                        } else if status == 1 {
                            if !h.rotation_read {
                                h.rotation_read = true;
                                let asset: *mut AnyObject = msg_send![&*h.item, asset];
                                if !asset.is_null() {
                                    let media_type = NSString::from_str("vide");
                                    let tracks: *mut AnyObject =
                                        msg_send![asset, tracksWithMediaType: &*media_type];
                                    if !tracks.is_null() {
                                        let count: usize = msg_send![tracks, count];
                                        if count > 0 {
                                            let track: *mut AnyObject =
                                                msg_send![tracks, objectAtIndex: 0usize];
                                            if !track.is_null() {
                                                let tr: CGAffineTransform =
                                                    msg_send![track, preferredTransform];
                                                h.rotation = Rotation::from_transform(tr);
                                            }
                                        }
                                    }
                                }
                            }
                            let dur_cm: CMTime = msg_send![&*h.item, duration];
                            let dur = CMTimeGetSeconds(dur_cm);
                            if dur.is_finite() && dur > 0.0 {
                                next_duration = Some(dur);
                            }
                            let cur_cm: CMTime = msg_send![&*h.player, currentTime];
                            let cur = CMTimeGetSeconds(cur_cm);
                            if cur.is_finite() && cur >= 0.0 {
                                next_time = cur;
                            }
                            let psize: CGSize = msg_send![&*h.item, presentationSize];
                            if psize.width > 1.0 && psize.height > 1.0 {
                                next_size = Some((
                                    psize.width.round() as u32,
                                    psize.height.round() as u32,
                                ));
                            }

                            if let Some(d) = next_duration
                                && want_play
                                && next_time >= (d - 0.06).max(0.0)
                            {
                                let rate: f32 = msg_send![&*h.player, rate];
                                if rate <= 0.01 {
                                    if looping {
                                        let z = cm_zero();
                                        let _: () = msg_send![
                                            &*h.player,
                                            seekToTime: z,
                                            toleranceBefore: z,
                                            toleranceAfter: z
                                        ];
                                        let _: () = msg_send![&*h.player, play];
                                        next_time = 0.0;
                                    } else {
                                        next_state = VideoState::Ended;
                                    }
                                }
                            }

                            if next_state != VideoState::Ended {
                                next_state = if want_play {
                                    VideoState::Playing
                                } else {
                                    VideoState::Ready
                                };
                            }

                            let host_t = CACurrentMediaTime();
                            let item_t: CMTime = msg_send![&*h.output, itemTimeForHostTime: host_t];
                            let has_new: Bool =
                                msg_send![&*h.output, hasNewPixelBufferForItemTime: item_t];
                            let need_first = self.surface.latest().is_none();
                            if has_new.as_bool() || need_first {
                                let mut display_t = cm_zero();
                                let mut pb: *mut CVBuffer = msg_send![
                                    &*h.output,
                                    copyPixelBufferForItemTime: item_t,
                                    itemTimeForDisplay: &mut display_t
                                ];
                                if pb.is_null() && need_first {
                                    pb = msg_send![
                                        &*h.output,
                                        copyPixelBufferForItemTime: cur_cm,
                                        itemTimeForDisplay: &mut display_t
                                    ];
                                }
                                if !pb.is_null() {
                                    let disp_secs = CMTimeGetSeconds(display_t);
                                    let bits = disp_secs.to_bits();
                                    if bits != h.last_item_time_bits || need_first {
                                        h.last_item_time_bits = bits;
                                        if let Some(frame) = copy_bgra_upright(pb, h.rotation) {
                                            next_size = Some((frame.width, frame.height));
                                            let id =
                                                self.frame_seq.fetch_add(1, Ordering::Relaxed);
                                            let _ = self.surface.push_bytes(frame, id);
                                            should_wake = true;
                                        }
                                    }
                                    CVPixelBufferRelease(pb);
                                }
                            }
                        }
                    }
                }

                if st.state != next_state
                    || (st.time - next_time).abs() >= 0.15
                    || st.duration != next_duration
                    || st.natural_size != next_size
                {
                    st.state = next_state;
                    st.time = next_time;
                    st.duration = next_duration;
                    st.natural_size = next_size;
                    should_wake = true;
                }
                st.waker.clone()
            };

            if should_wake && let Some(w) = waker {
                w();
            }
        }
    }

    impl Drop for MacVideoPlayer {
        fn drop(&mut self) {
            if let Ok(mut st) = self.inner.lock()
                && let Some(handles) = st.handles.take()
            {
                run_on_main(move || {
                    // SAFETY: pauses and releases `AVPlayer` on AppKit's main thread.
                    unsafe {
                        let _: () = msg_send![&*handles.player, pause];
                    }
                    drop(handles);
                });
            }
        }
    }

    fn pump_all_on_main() {
        let live: Vec<Arc<MacVideoPlayer>> = {
            let Ok(mut reg) = registry().lock() else {
                return;
            };
            let mut out = Vec::new();
            reg.retain(|w| {
                if let Some(p) = w.upgrade() {
                    out.push(p);
                    true
                } else {
                    false
                }
            });
            out
        };
        for player in live {
            let should_tick = {
                let Ok(st) = player.inner.lock() else {
                    continue;
                };
                st.handles.is_some()
                    && (st.want_play
                        || st.state == VideoState::Loading
                        || player.surface.latest().is_none())
            };
            if should_tick {
                player.tick_on_main();
            }
        }
    }

    impl NativeVideoPlayer for MacVideoPlayer {
        fn surface(&self) -> &NativeSurface {
            &self.surface
        }

        fn state(&self) -> VideoState {
            self.inner
                .lock()
                .map(|s| s.state.clone())
                .unwrap_or(VideoState::Loading)
        }

        fn is_playing(&self) -> bool {
            self.inner.lock().map(|s| s.want_play).unwrap_or(false)
        }

        fn muted(&self) -> bool {
            self.inner.lock().map(|s| s.muted).unwrap_or(true)
        }

        fn time(&self) -> f64 {
            self.inner.lock().map(|s| s.time).unwrap_or(0.0)
        }

        fn duration(&self) -> Option<f64> {
            self.inner.lock().ok().and_then(|s| s.duration)
        }

        fn natural_size(&self) -> Option<(u32, u32)> {
            self.inner.lock().ok().and_then(|s| s.natural_size)
        }

        fn play(&self) {
            if let Ok(mut st) = self.inner.lock() {
                st.want_play = true;
            }
            let need_init = self
                .inner
                .lock()
                .map(|s| s.handles.is_none())
                .unwrap_or(false);
            if need_init {
                if let Some(arc) = find_self(self) {
                    arc.ensure_initialized();
                }
                return;
            }
            if let Some(arc) = find_self(self) {
                run_on_main(move || {
                    if let Ok(st) = arc.inner.lock()
                        && let Some(h) = &st.handles
                    {
                        // SAFETY: `h.player` is a live `AVPlayer` on the main queue.
                        unsafe {
                            let _: () = msg_send![&*h.player, play];
                        }
                    }
                });
            }
        }

        fn pause(&self) {
            if let Ok(mut st) = self.inner.lock() {
                st.want_play = false;
                if st.state == VideoState::Playing {
                    st.state = VideoState::Ready;
                }
            }
            if let Some(arc) = find_self(self) {
                run_on_main(move || {
                    if let Ok(st) = arc.inner.lock()
                        && let Some(h) = &st.handles
                    {
                        // SAFETY: `h.player` is a live `AVPlayer` on the main queue.
                        unsafe {
                            let _: () = msg_send![&*h.player, pause];
                        }
                    }
                });
            }
        }

        fn set_muted(&self, muted: bool) {
            if let Ok(mut st) = self.inner.lock() {
                st.muted = muted;
            }
            if let Some(arc) = find_self(self) {
                run_on_main(move || {
                    if let Ok(st) = arc.inner.lock()
                        && let Some(h) = &st.handles
                    {
                        // SAFETY: `h.player` is a live `AVPlayer` on the main queue.
                        unsafe {
                            let _: () = msg_send![&*h.player, setMuted: Bool::new(muted)];
                        }
                    }
                });
            }
        }

        fn set_looping(&self, looping: bool) {
            if let Ok(mut st) = self.inner.lock() {
                st.looping = looping;
            }
        }

        fn seek(&self, seconds: f64) {
            let clamped = seconds.max(0.0);
            if let Ok(mut st) = self.inner.lock() {
                st.time = clamped;
                if st.handles.is_none() {
                    st.pending_seek = Some(clamped);
                }
            }
            if let Some(arc) = find_self(self) {
                run_on_main(move || {
                    if let Ok(mut st) = arc.inner.lock()
                        && let Some(h) = st.handles.as_mut()
                    {
                        h.last_item_time_bits = u64::MAX;
                        // SAFETY: `h.player` is a live `AVPlayer` on the main queue.
                        unsafe {
                            let target = CMTimeMakeWithSeconds(clamped, 600);
                            let zero = cm_zero();
                            let _: () = msg_send![
                                &*h.player,
                                seekToTime: target,
                                toleranceBefore: zero,
                                toleranceAfter: zero
                            ];
                        }
                    }
                    arc.tick_on_main();
                });
            }
        }

        fn seek_fast(&self, seconds: f64) {
            let clamped = seconds.max(0.0);
            if let Ok(mut st) = self.inner.lock() {
                st.time = clamped;
                if st.handles.is_none() {
                    st.pending_seek = Some(clamped);
                }
            }
            if let Some(arc) = find_self(self) {
                run_on_main(move || {
                    if let Ok(mut st) = arc.inner.lock()
                        && let Some(h) = st.handles.as_mut()
                    {
                        h.last_item_time_bits = u64::MAX;
                        // SAFETY: `h.player` is a live `AVPlayer` on the main queue.
                        unsafe {
                            let target = CMTimeMakeWithSeconds(clamped, 600);
                            let tol = CMTimeMakeWithSeconds(0.25, 600);
                            let _: () = msg_send![
                                &*h.player,
                                seekToTime: target,
                                toleranceBefore: tol,
                                toleranceAfter: tol
                            ];
                        }
                    }
                    arc.tick_on_main();
                });
            }
        }

        fn preload(&self) {
            if let Some(arc) = find_self(self) {
                arc.ensure_initialized();
            }
        }

        fn set_waker(&self, waker: Waker) {
            self.surface.set_waker(waker.clone());
            if let Ok(mut st) = self.inner.lock() {
                st.waker = Some(waker);
            }
        }
    }

    fn find_self(target: &MacVideoPlayer) -> Option<Arc<MacVideoPlayer>> {
        let ptr = target as *const MacVideoPlayer;
        let reg = registry().lock().ok()?;
        for weak in reg.iter() {
            if let Some(arc) = weak.upgrade()
                && Arc::as_ptr(&arc) == ptr
            {
                return Some(arc);
            }
        }
        None
    }

    register_native_backend(Arc::new(|url, bearer| MacVideoPlayer::new(url, bearer)));
}

#[cfg(not(target_os = "macos"))]
pub fn install_mac_video() {}
