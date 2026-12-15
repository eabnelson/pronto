//! Animated loading mark matching the web startup splash (`clients/pronto/canvas/splash.ts`):
//! the centered 80×80 Pronto silhouette gently breathing while two travelling sine waves with
//! synced rounded end caps glide across it. Under Reduce Motion it falls back to the static mark.

#![cfg_attr(target_arch = "wasm32", allow(dead_code))]

use std::f32::consts::TAU as TAU_F32;
use std::f64::consts::TAU as TAU_F64;

use rune::{Beat, Color, Easing, El, Icon, LineCap, LoopSpec, Sequence, Shape, col, el, icon};

use feed_ui::Theme;

const VIEW: f32 = 256.0;
pub(crate) const MARK_SIZE: f32 = 80.0;
const SCALE: f32 = MARK_SIZE / VIEW;
const STROKE_DESIGN: f32 = 14.4;
const STROKE_PT: f32 = STROKE_DESIGN * SCALE;
const CAP_RADIUS_DESIGN: f32 = STROKE_DESIGN * 0.5;
const CAP_RADIUS_PT: f32 = STROKE_PT * 0.5;

const WAVE_PERIOD: f64 = 1.35;
const BREATHE_PERIOD: f64 = 2.6;
const WAVE_PERIODS: usize = 4;
const WAVE_SAMPLES_PER_PERIOD: usize = 64;
const CAP_STEPS: usize = 32;

const WAVE_0_LEFT: f32 = 50.0;
const WAVE_0_TOP: f32 = 89.0;
const WAVE_0_SPAN: f32 = 156.0;
const WAVE_0_HEIGHT: f32 = 40.0;
const WAVE_0_LAMBDA: f32 = 132.0;
const WAVE_0_AMP: f32 = 7.2;

const WAVE_1_LEFT: f32 = 51.0;
const WAVE_1_TOP: f32 = 135.0;
const WAVE_1_SPAN: f32 = 114.0;
const WAVE_1_HEIGHT: f32 = 40.0;
const WAVE_1_LAMBDA: f32 = 122.0;
const WAVE_1_AMP: f32 = 6.5;
const WAVE_1_PHASE: f64 = 1053.0 / 1350.0; // 0.78 cycles (web animation-delay: -1053ms)

/// Outer Pronto silhouette without the cut-out static waves (from `the web mark`).
static MARK_SILHOUETTE: Icon = Icon {
    name: "zf-logo-silhouette",
    view: VIEW,
    body: r##"<path fill="currentColor" d="M 159.803098 55.858276 C 155.467311 56.061051 147.291068 56.439009 141.633961 56.697842 C 128.568352 57.296531 114.274269 57.259743 90.94467 56.567769 C 80.116152 56.246307 70.037856 56.161781 66.628351 56.364118 C 47.747094 57.482664 34.960902 66.3811 28.658244 82.789645 C 27.076777 86.90689 25.443193 93.46444 24.621583 98.994101 C 23.803477 104.50055 23.788586 152.949684 24.602751 159.870301 C 26.13867 172.924523 28.273717 181.905734 31.138402 187.363132 C 35.60908 195.878792 46.253656 200.378814 61.919423 200.374872 C 64.930387 200.374434 73.404879 199.994286 80.751629 199.53005 C 88.098379 199.066253 99.134928 198.475885 105.277293 198.218365 C 111.419657 197.961284 117.923338 197.642888 119.729916 197.511501 C 121.536494 197.379675 137.500073 197.096754 155.204536 196.882155 C 172.908999 196.667555 189.562363 196.275144 192.21201 196.009742 C 201.167381 195.112803 209.851218 193.02418 214.547882 190.637308 C 219.509949 188.115544 224.819755 183.32428 227.252614 179.173312 C 228.910286 176.344539 230.385329 172.331966 231.256428 168.28129 C 232.254097 163.644187 232.247528 150.046021 231.238472 130.965055 C 229.198024 92.374799 226.88867 74.736468 222.827045 66.720955 C 221.265724 63.640357 218.147899 60.445889 215.478981 59.193329 C 212.753129 57.913615 208.141866 56.894924 202.28505 56.278278 C 196.432176 55.662509 169.652341 55.397544 159.803098 55.858276 Z"/>"##,
};

const BREATHE_BEATS: &[Beat] = &[
    Beat::new(0.0).scale(1.0).opacity(0.96),
    Beat::new(BREATHE_PERIOD * 0.5)
        .scale(1.028)
        .opacity(1.0)
        .easing(Easing::EASE_IN_OUT),
    Beat::new(BREATHE_PERIOD)
        .scale(1.0)
        .opacity(0.96)
        .easing(Easing::EASE_IN_OUT),
];

const fn sin_turns(turns: f64) -> f64 {
    let mut x = turns - (turns as i64 as f64);
    if x < 0.0 {
        x += 1.0;
    }
    let t = if x <= 0.25 {
        x * TAU_F64
    } else if x <= 0.75 {
        (0.5 - x) * TAU_F64
    } else {
        (x - 1.0) * TAU_F64
    };
    let t2 = t * t;
    let t3 = t * t2;
    let t5 = t3 * t2;
    let t7 = t5 * t2;
    let t9 = t7 * t2;
    let t11 = t9 * t2;
    let t13 = t11 * t2;
    t - t3 / 6.0 + t5 / 120.0 - t7 / 5040.0 + t9 / 362_880.0 - t11 / 39_916_800.0
        + t13 / 6_227_020_800.0
}

const fn cap_beats(amp_design: f32, phase_turns: f64) -> [Beat; CAP_STEPS + 1] {
    let amp_pt = amp_design as f64 * SCALE as f64;
    let mut beats = [Beat::new(0.0); CAP_STEPS + 1];
    let mut i = 0;
    while i <= CAP_STEPS {
        let frac = i as f64 / CAP_STEPS as f64;
        let dy = (amp_pt * sin_turns(frac + phase_turns)) as f32;
        beats[i] = Beat::new(frac * WAVE_PERIOD)
            .translate(0.0, dy)
            .easing(Easing::LINEAR);
        i += 1;
    }
    beats
}

const CAP_0L_BEATS: [Beat; CAP_STEPS + 1] = cap_beats(WAVE_0_AMP, 0.0);
const CAP_0R_BEATS: [Beat; CAP_STEPS + 1] =
    cap_beats(WAVE_0_AMP, -(WAVE_0_SPAN as f64 / WAVE_0_LAMBDA as f64));
const CAP_1L_BEATS: [Beat; CAP_STEPS + 1] = cap_beats(WAVE_1_AMP, WAVE_1_PHASE);
const CAP_1R_BEATS: [Beat; CAP_STEPS + 1] = cap_beats(
    WAVE_1_AMP,
    WAVE_1_PHASE - (WAVE_1_SPAN as f64 / WAVE_1_LAMBDA as f64),
);

fn wave_shape(lambda: f32, amp: f32, height: f32, color: Color) -> Shape {
    let total_w = lambda * WAVE_PERIODS as f32;
    let total_steps = WAVE_PERIODS * WAVE_SAMPLES_PER_PERIOD;
    let mid_y = height * 0.5;
    let mut points = Vec::with_capacity(total_steps + 1);
    for i in 0..=total_steps {
        let u = total_w * (i as f32 / total_steps as f32);
        let y = mid_y - amp * (TAU_F32 * (u / lambda)).sin();
        points.push([u, y]);
    }
    Shape::new().view_box(total_w, height).stroke_with(
        points,
        false,
        STROKE_PT,
        LineCap::Round,
        color,
    )
}

fn cap_dot(
    key: &'static str,
    x_design: f32,
    y_design: f32,
    bg: Color,
    beats: &'static [Beat],
) -> El {
    el().key(key)
        .absolute(x_design * SCALE, y_design * SCALE)
        .size(STROKE_PT, STROKE_PT)
        .radius(CAP_RADIUS_PT)
        .fill(bg)
        .pixel_snap(false)
        .sequence(Sequence::new(beats).repeating())
}

/// Centered 80×80 animated wavy Pronto loading mark matching the web startup splash.
pub(crate) fn loading_mark(t: &Theme, reduced_motion: bool) -> El {
    let bg = if t.dark { Color::BLACK } else { Color::WHITE };
    let fg = if t.dark { Color::WHITE } else { Color::BLACK };

    if reduced_motion {
        return el()
            .key("status/loading-mark")
            .size(MARK_SIZE, MARK_SIZE)
            .child(icon(&crate::LOGO, MARK_SIZE).color(fg));
    }

    let wave_0_w = WAVE_0_LAMBDA * WAVE_PERIODS as f32;
    let wave_1_w = WAVE_1_LAMBDA * WAVE_PERIODS as f32;
    let wave_0_from = -2.0 / WAVE_PERIODS as f32;
    let wave_0_to = -1.0 / WAVE_PERIODS as f32;
    let wave_1_from = -(2.0 - WAVE_1_PHASE as f32) / WAVE_PERIODS as f32;
    let wave_1_to = -(1.0 - WAVE_1_PHASE as f32) / WAVE_PERIODS as f32;

    let pulse = el()
        .key("status/loading-pulse")
        .size(MARK_SIZE, MARK_SIZE)
        .pixel_snap(false)
        .sequence(Sequence::new(BREATHE_BEATS).repeating())
        .child(icon(&MARK_SILHOUETTE, MARK_SIZE).color(fg))
        .child(
            el().key("status/loading-wave-0")
                .absolute(WAVE_0_LEFT * SCALE, WAVE_0_TOP * SCALE)
                .size(WAVE_0_SPAN * SCALE, WAVE_0_HEIGHT * SCALE)
                .clip_soft(0.0)
                .child(
                    el().key("status/loading-wave-0-track")
                        .absolute(0.0, 0.0)
                        .size(wave_0_w * SCALE, WAVE_0_HEIGHT * SCALE)
                        .pixel_snap(false)
                        .shape(wave_shape(WAVE_0_LAMBDA, WAVE_0_AMP, WAVE_0_HEIGHT, bg))
                        .looping(
                            LoopSpec::slide(WAVE_PERIOD, [wave_0_from, 0.0], [wave_0_to, 0.0])
                                .easing(Easing::LINEAR),
                        ),
                ),
        )
        .child(cap_dot(
            "status/loading-cap-0l",
            WAVE_0_LEFT - CAP_RADIUS_DESIGN,
            WAVE_0_TOP + WAVE_0_HEIGHT * 0.5 - CAP_RADIUS_DESIGN,
            bg,
            &CAP_0L_BEATS,
        ))
        .child(cap_dot(
            "status/loading-cap-0r",
            WAVE_0_LEFT + WAVE_0_SPAN - CAP_RADIUS_DESIGN,
            WAVE_0_TOP + WAVE_0_HEIGHT * 0.5 - CAP_RADIUS_DESIGN,
            bg,
            &CAP_0R_BEATS,
        ))
        .child(
            el().key("status/loading-wave-1")
                .absolute(WAVE_1_LEFT * SCALE, WAVE_1_TOP * SCALE)
                .size(WAVE_1_SPAN * SCALE, WAVE_1_HEIGHT * SCALE)
                .clip_soft(0.0)
                .child(
                    el().key("status/loading-wave-1-track")
                        .absolute(0.0, 0.0)
                        .size(wave_1_w * SCALE, WAVE_1_HEIGHT * SCALE)
                        .pixel_snap(false)
                        .shape(wave_shape(WAVE_1_LAMBDA, WAVE_1_AMP, WAVE_1_HEIGHT, bg))
                        .looping(
                            LoopSpec::slide(WAVE_PERIOD, [wave_1_from, 0.0], [wave_1_to, 0.0])
                                .easing(Easing::LINEAR),
                        ),
                ),
        )
        .child(cap_dot(
            "status/loading-cap-1l",
            WAVE_1_LEFT - CAP_RADIUS_DESIGN,
            WAVE_1_TOP + WAVE_1_HEIGHT * 0.5 - CAP_RADIUS_DESIGN,
            bg,
            &CAP_1L_BEATS,
        ))
        .child(cap_dot(
            "status/loading-cap-1r",
            WAVE_1_LEFT + WAVE_1_SPAN - CAP_RADIUS_DESIGN,
            WAVE_1_TOP + WAVE_1_HEIGHT * 0.5 - CAP_RADIUS_DESIGN,
            bg,
            &CAP_1R_BEATS,
        ));

    el().key("status/loading-mark")
        .size(MARK_SIZE, MARK_SIZE)
        .child(pulse)
}

/// Full-bleed startup loading splash matching `clients/pronto/canvas/splash.ts`.
pub(crate) fn splash_screen(t: &Theme, reduced_motion: bool) -> El {
    let bg = if t.dark { Color::BLACK } else { Color::WHITE };
    col()
        .key("status/loading")
        .w_full()
        .h_full()
        .fill(bg)
        .items_center()
        .justify_center()
        .role("status")
        .label("Loading Pronto")
        .child(loading_mark(t, reduced_motion))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cap_beats_match_wave_endpoints_across_full_cycle() {
        let wave_y = |x_slot: f64, lambda: f64, amp: f64, phase_offset: f64, p: f64| -> f64 {
            let u = x_slot + (2.0 - phase_offset - p) * lambda;
            -(amp * SCALE as f64) * (TAU_F64 * (u / lambda)).sin()
        };

        for (i, beat) in CAP_0L_BEATS.iter().enumerate() {
            let p = i as f64 / CAP_STEPS as f64;
            let expected = wave_y(0.0, WAVE_0_LAMBDA as f64, WAVE_0_AMP as f64, 0.0, p);
            assert!(
                (beat.translate[1] as f64 - expected).abs() < 1e-4,
                "cap-0l mismatch at step {i}: got {}, expected {expected}",
                beat.translate[1]
            );
        }
        for (i, beat) in CAP_0R_BEATS.iter().enumerate() {
            let p = i as f64 / CAP_STEPS as f64;
            let expected = wave_y(
                WAVE_0_SPAN as f64,
                WAVE_0_LAMBDA as f64,
                WAVE_0_AMP as f64,
                0.0,
                p,
            );
            assert!(
                (beat.translate[1] as f64 - expected).abs() < 1e-4,
                "cap-0r mismatch at step {i}: got {}, expected {expected}",
                beat.translate[1]
            );
        }
        for (i, beat) in CAP_1L_BEATS.iter().enumerate() {
            let p = i as f64 / CAP_STEPS as f64;
            let expected = wave_y(
                0.0,
                WAVE_1_LAMBDA as f64,
                WAVE_1_AMP as f64,
                WAVE_1_PHASE,
                p,
            );
            assert!(
                (beat.translate[1] as f64 - expected).abs() < 1e-4,
                "cap-1l mismatch at step {i}: got {}, expected {expected}",
                beat.translate[1]
            );
        }
        for (i, beat) in CAP_1R_BEATS.iter().enumerate() {
            let p = i as f64 / CAP_STEPS as f64;
            let expected = wave_y(
                WAVE_1_SPAN as f64,
                WAVE_1_LAMBDA as f64,
                WAVE_1_AMP as f64,
                WAVE_1_PHASE,
                p,
            );
            assert!(
                (beat.translate[1] as f64 - expected).abs() < 1e-4,
                "cap-1r mismatch at step {i}: got {}, expected {expected}",
                beat.translate[1]
            );
        }
    }
}
