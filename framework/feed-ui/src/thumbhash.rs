//! Compact (~25-byte) image placeholders using Evan Wallace's ThumbHash algorithm.
//!
//! Encoded on upload from a small RGBA thumbnail as `"th:<base64url>"` and decoded
//! synchronously on frame 0 into a cached `rune::Pixels` (~32 px) before the full photo loads.

use std::collections::{HashMap, VecDeque};
use std::f32::consts::PI;

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use rune::Pixels;

pub const PREFIX: &str = "th:";
const MAX_CACHE_ENTRIES: usize = 256;

/// Bounded FIFO/LRU cache of decoded ThumbHash `Pixels` (~3 KB each; ≤768 KB total).
#[derive(Default)]
pub struct ThumbHashCache {
    map: HashMap<String, Pixels>,
    order: VecDeque<String>,
}

impl ThumbHashCache {
    pub fn get_or_decode(&mut self, placeholder: &str) -> Option<&Pixels> {
        let encoded = placeholder.strip_prefix(PREFIX)?;
        if !self.map.contains_key(encoded) {
            let (w, h, rgba) = decode_rgba(encoded)?;
            if self.map.len() >= MAX_CACHE_ENTRIES
                && let Some(oldest) = self.order.pop_front()
            {
                self.map.remove(&oldest);
            }
            let key = encoded.to_owned();
            self.order.push_back(key.clone());
            self.map.insert(key, Pixels::from_rgba(w, h, rgba));
        }
        self.map.get(encoded)
    }

    pub fn clear(&mut self) {
        self.map.clear();
        self.order.clear();
    }
}

/// Encodes straight-alpha RGBA8 pixels (automatically downsampled to ≤64 px on the long edge)
/// into `"th:<base64url>"`.
pub fn encode_rgba(width: u32, height: u32, rgba: &[u8]) -> Option<String> {
    if width == 0 || height == 0 || rgba.len() < (width as usize).checked_mul(height as usize)?.checked_mul(4)? {
        return None;
    }
    let (w, h, small) = downsample(width, height, rgba, 64);
    let hash = rgba_to_thumbhash(w, h, &small);
    Some(format!("{PREFIX}{}", URL_SAFE_NO_PAD.encode(hash)))
}

/// Decodes unpadded base64url ThumbHash bytes (with or without `"th:"` prefix) into straight RGBA8.
pub fn decode_rgba(encoded: &str) -> Option<(u32, u32, Vec<u8>)> {
    let raw = encoded.strip_prefix(PREFIX).unwrap_or(encoded);
    if raw.len() < 7 || raw.len() > 64 {
        return None;
    }
    let bytes = URL_SAFE_NO_PAD.decode(raw).ok()?;
    thumbhash_to_rgba(&bytes)
}

fn downsample(width: u32, height: u32, rgba: &[u8], max_side: u32) -> (usize, usize, Vec<u8>) {
    let longest = width.max(height);
    if longest <= max_side {
        return (width as usize, height as usize, rgba[..(width * height * 4) as usize].to_vec());
    }
    let scale = max_side as f32 / longest as f32;
    let out_w = ((width as f32 * scale).round() as usize).clamp(1, max_side as usize);
    let out_h = ((height as f32 * scale).round() as usize).clamp(1, max_side as usize);
    let mut out = vec![0u8; out_w * out_h * 4];
    let src_w = width as usize;
    let src_h = height as usize;
    for y in 0..out_h {
        let sy = ((y * src_h) / out_h).min(src_h - 1);
        for x in 0..out_w {
            let sx = ((x * src_w) / out_w).min(src_w - 1);
            let si = (sy * src_w + sx) * 4;
            let di = (y * out_w + x) * 4;
            out[di..di + 4].copy_from_slice(&rgba[si..si + 4]);
        }
    }
    (out_w, out_h, out)
}

fn rgba_to_thumbhash(w: usize, h: usize, rgba: &[u8]) -> Vec<u8> {
    let count = w * h;
    let (mut avg_r, mut avg_g, mut avg_b, mut avg_a) = (0.0_f32, 0.0_f32, 0.0_f32, 0.0_f32);
    for i in 0..count {
        let j = i * 4;
        let alpha = rgba[j + 3] as f32 / 255.0;
        avg_r += alpha / 255.0 * rgba[j] as f32;
        avg_g += alpha / 255.0 * rgba[j + 1] as f32;
        avg_b += alpha / 255.0 * rgba[j + 2] as f32;
        avg_a += alpha;
    }
    if avg_a > 0.0 {
        avg_r /= avg_a;
        avg_g /= avg_a;
        avg_b /= avg_a;
    }

    let has_alpha = avg_a < count as f32;
    let l_limit = if has_alpha { 5 } else { 7 };
    let max_wh = w.max(h) as f32;
    let lx = ((l_limit * w) as f32 / max_wh).round().max(1.0) as usize;
    let ly = ((l_limit * h) as f32 / max_wh).round().max(1.0) as usize;

    let mut l = vec![0.0_f32; count];
    let mut p = vec![0.0_f32; count];
    let mut q = vec![0.0_f32; count];
    let mut a = vec![0.0_f32; count];
    for i in 0..count {
        let j = i * 4;
        let alpha = rgba[j + 3] as f32 / 255.0;
        let r = avg_r * (1.0 - alpha) + alpha / 255.0 * rgba[j] as f32;
        let g = avg_g * (1.0 - alpha) + alpha / 255.0 * rgba[j + 1] as f32;
        let b = avg_b * (1.0 - alpha) + alpha / 255.0 * rgba[j + 2] as f32;
        l[i] = (r + g + b) / 3.0;
        p[i] = (r + g) / 2.0 - b;
        q[i] = r - g;
        a[i] = alpha;
    }

    let encode_channel = |channel: &[f32], nx: usize, ny: usize| -> (f32, Vec<f32>, f32) {
        let mut dc = 0.0_f32;
        let mut ac = Vec::new();
        let mut scale = 0.0_f32;
        let mut fx = vec![0.0_f32; w];
        for cy in 0..ny {
            let mut cx = 0;
            while cx * ny < nx * (ny - cy) {
                let mut f = 0.0_f32;
                for (x, slot) in fx.iter_mut().enumerate() {
                    *slot = (PI / w as f32 * cx as f32 * (x as f32 + 0.5)).cos();
                }
                for y in 0..h {
                    let fy = (PI / h as f32 * cy as f32 * (y as f32 + 0.5)).cos();
                    let row = y * w;
                    for (x, &fx_val) in fx.iter().enumerate() {
                        f += channel[row + x] * fx_val * fy;
                    }
                }
                let factor = if cx > 0 && cy > 0 { 2.0 } else { 1.0 };
                f = f * factor / count as f32;
                if cx > 0 || cy > 0 {
                    ac.push(f);
                    scale = scale.max(f.abs());
                } else {
                    dc = f;
                }
                cx += 1;
            }
        }
        if scale > 0.0 {
            for val in &mut ac {
                *val = 0.5 + 0.5 / scale * *val;
            }
        }
        (dc, ac, scale)
    };

    let (l_dc, l_ac, l_scale) = encode_channel(&l, lx, ly);
    let (p_dc, p_ac, p_scale) = encode_channel(&p, 3, 3);
    let (q_dc, q_ac, q_scale) = encode_channel(&q, 3, 3);
    let (a_dc, a_ac, a_scale) = if has_alpha {
        encode_channel(&a, 5, 5)
    } else {
        (1.0, Vec::new(), 0.0)
    };

    let is_landscape = w > h;
    let header24 = (63.0 * l_dc).round().clamp(0.0, 63.0) as u32
        | (((31.5 + 31.5 * p_dc).round().clamp(0.0, 63.0) as u32) << 6)
        | (((31.5 + 31.5 * q_dc).round().clamp(0.0, 63.0) as u32) << 12)
        | (((31.0 * l_scale).round().clamp(0.0, 31.0) as u32) << 18)
        | (if has_alpha { 1 << 23 } else { 0 });
    let header16 = ((if is_landscape { ly } else { lx }).min(7)) as u32
        | (((63.0 * p_scale / 1.25).round().clamp(0.0, 63.0) as u32) << 3)
        | (((63.0 * q_scale / 1.25).round().clamp(0.0, 63.0) as u32) << 9)
        | (if is_landscape { 1 << 15 } else { 0 });

    let mut hash = vec![
        (header24 & 255) as u8,
        ((header24 >> 8) & 255) as u8,
        ((header24 >> 16) & 255) as u8,
        (header16 & 255) as u8,
        ((header16 >> 8) & 255) as u8,
    ];
    if has_alpha {
        hash.push((((15.0 * a_dc).round() as u8) & 15) | ((((15.0 * a_scale).round() as u8) & 15) << 4));
    }
    let mut is_odd = false;
    let channels: &[&[f32]] = if has_alpha {
        &[&l_ac, &p_ac, &q_ac, &a_ac]
    } else {
        &[&l_ac, &p_ac, &q_ac]
    };
    for ac in channels {
        for &f in *ac {
            let u = (15.0 * f).round().clamp(0.0, 15.0) as u8;
            if is_odd {
                *hash.last_mut().unwrap() |= u << 4;
            } else {
                hash.push(u);
            }
            is_odd = !is_odd;
        }
    }
    hash
}

fn thumbhash_to_rgba(hash: &[u8]) -> Option<(u32, u32, Vec<u8>)> {
    if hash.len() < 5 {
        return None;
    }
    let header24 = hash[0] as u32 | ((hash[1] as u32) << 8) | ((hash[2] as u32) << 16);
    let header16 = hash[3] as u32 | ((hash[4] as u32) << 8);
    let l_dc = (header24 & 63) as f32 / 63.0;
    let p_dc = ((header24 >> 6) & 63) as f32 / 31.5 - 1.0;
    let q_dc = ((header24 >> 12) & 63) as f32 / 31.5 - 1.0;
    let l_scale = ((header24 >> 18) & 31) as f32 / 31.0;
    let has_alpha = (header24 >> 23) != 0;
    let p_scale = ((header16 >> 3) & 63) as f32 / 63.0;
    let q_scale = ((header16 >> 9) & 63) as f32 / 63.0;
    let is_landscape = (header16 >> 15) != 0;
    let lx = if is_landscape {
        if has_alpha { 5 } else { 7 }
    } else {
        (header16 & 7) as usize
    };
    let ly = if is_landscape {
        (header16 & 7) as usize
    } else if has_alpha {
        5
    } else {
        7
    };
    if lx == 0 || ly == 0 {
        return None;
    }
    if has_alpha && hash.len() < 6 {
        return None;
    }
    let a_dc = if has_alpha { (hash[5] & 15) as f32 / 15.0 } else { 1.0 };
    let a_scale = if has_alpha { (hash[5] >> 4) as f32 / 15.0 } else { 1.0 };

    let ac_start = if has_alpha { 6 } else { 5 };
    let mut ac_index = 0usize;
    let mut decode_channel = |nx: usize, ny: usize, scale: f32| -> Option<Vec<f32>> {
        let mut ac = Vec::new();
        for cy in 0..ny {
            let mut cx = if cy > 0 { 0 } else { 1 };
            while cx * ny < nx * (ny - cy) {
                let byte_index = ac_start + (ac_index >> 1);
                let byte = *hash.get(byte_index)?;
                let nibble = (byte >> ((ac_index & 1) << 2)) & 15;
                ac.push((nibble as f32 / 7.5 - 1.0) * scale);
                ac_index += 1;
                cx += 1;
            }
        }
        Some(ac)
    };

    let l_ac = decode_channel(lx, ly, l_scale)?;
    let p_ac = decode_channel(3, 3, p_scale * 1.25)?;
    let q_ac = decode_channel(3, 3, q_scale * 1.25)?;
    let a_ac = if has_alpha {
        decode_channel(5, 5, a_scale)?
    } else {
        Vec::new()
    };

    let ratio = lx as f32 / ly as f32;
    let w = (if ratio > 1.0 { 32.0 } else { 32.0 * ratio }).round().max(1.0) as usize;
    let h = (if ratio > 1.0 { 32.0 / ratio } else { 32.0 }).round().max(1.0) as usize;
    let mut rgba = vec![0u8; w * h * 4];
    let mut fx = vec![0.0_f32; lx.max(5)];
    let mut fy = vec![0.0_f32; ly.max(5)];

    for y in 0..h {
        for (cy, slot) in fy.iter_mut().enumerate() {
            *slot = (PI / h as f32 * (y as f32 + 0.5) * cy as f32).cos();
        }
        for x in 0..w {
            for (cx, slot) in fx.iter_mut().enumerate() {
                *slot = (PI / w as f32 * (x as f32 + 0.5) * cx as f32).cos();
            }
            let (mut l, mut p, mut q, mut a) = (l_dc, p_dc, q_dc, a_dc);
            let mut j = 0;
            for cy in 0..ly {
                let fy2 = fy[cy] * 2.0;
                let mut cx = if cy > 0 { 0 } else { 1 };
                while cx * ly < lx * (ly - cy) {
                    l += l_ac[j] * fx[cx] * fy2;
                    j += 1;
                    cx += 1;
                }
            }
            j = 0;
            for cy in 0..3 {
                let fy2 = fy[cy] * 2.0;
                let mut cx = if cy > 0 { 0 } else { 1 };
                while cx < 3 - cy {
                    let f = fx[cx] * fy2;
                    p += p_ac[j] * f;
                    q += q_ac[j] * f;
                    j += 1;
                    cx += 1;
                }
            }
            if has_alpha {
                j = 0;
                for cy in 0..5 {
                    let fy2 = fy[cy] * 2.0;
                    let mut cx = if cy > 0 { 0 } else { 1 };
                    while cx < 5 - cy {
                        a += a_ac[j] * fx[cx] * fy2;
                        j += 1;
                        cx += 1;
                    }
                }
            }
            let b = l - (2.0 / 3.0) * p;
            let r = (3.0 * l - b + q) / 2.0;
            let g = r - q;
            let out = (y * w + x) * 4;
            rgba[out] = (r.clamp(0.0, 1.0) * 255.0).round() as u8;
            rgba[out + 1] = (g.clamp(0.0, 1.0) * 255.0).round() as u8;
            rgba[out + 2] = (b.clamp(0.0, 1.0) * 255.0).round() as u8;
            rgba[out + 3] = (a.clamp(0.0, 1.0) * 255.0).round() as u8;
        }
    }
    Some((w as u32, h as u32, rgba))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_and_decodes_thumbhash_and_rejects_invalid_inputs() {
        let mut rgba = vec![0u8; 16 * 12 * 4];
        for px in rgba.chunks_exact_mut(4) {
            px.copy_from_slice(&[30, 140, 220, 255]);
        }
        let encoded = encode_rgba(16, 12, &rgba).expect("encoded thumbhash");
        assert!(encoded.starts_with(PREFIX));
        let (w, h, out) = decode_rgba(&encoded).expect("decoded thumbhash");
        assert!(w > h && w <= 32 && h <= 32);
        assert_eq!(out.len(), (w * h * 4) as usize);

        // Wide banner (>3:1) must encode/decode cleanly without miscounting lx/ly.
        let banner = vec![200u8; 64 * 12 * 4];
        let encoded_banner = encode_rgba(64, 12, &banner).expect("banner thumbhash");
        let (bw, bh, bout) = decode_rgba(&encoded_banner).expect("decoded banner");
        assert!(bw > bh * 3);
        assert_eq!(bout.len(), (bw * bh * 4) as usize);

        assert!(decode_rgba("not-a-thumbhash").is_none());
        assert!(decode_rgba("th:AA").is_none());
    }
}
