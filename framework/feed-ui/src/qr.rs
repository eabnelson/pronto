//! Pure-Rust scannable QR code element drawn directly with Rune rectangles (run-length encoded
//! per row so a WhatsApp pairing QR renders smoothly on macOS, iOS, and Web).

use qrcode::{Color as QrColor, QrCode};
use rune::{Color, El, col, el, row, text};

use crate::Theme;

/// Renders `data` as a high-contrast scannable QR code inside a white quiet-zone card.
pub fn qr_card(data: &str, target_px: f32, t: &Theme) -> El {
    let Ok(code) = QrCode::new(data.as_bytes()) else {
        return row()
            .size(target_px, target_px)
            .radius(14.0)
            .center()
            .fill(t.raised)
            .child(
                text("Unable to render QR code")
                    .font(t.ty.small)
                    .color(t.muted),
            );
    };

    let width = code.width();
    let colors = code.to_colors();
    let cell = (target_px / width as f32).floor().max(2.0);
    let matrix_px = cell * width as f32;
    let quiet = (cell * 3.0).clamp(12.0, 18.0);

    let mut rows_col = col().size(matrix_px, matrix_px);
    for y in 0..width {
        let mut line = row().size(matrix_px, cell);
        let row_start = y * width;
        let mut x = 0;
        while x < width {
            let is_dark = colors[row_start + x] == QrColor::Dark;
            let mut end = x + 1;
            while end < width && (colors[row_start + end] == QrColor::Dark) == is_dark {
                end += 1;
            }
            let span_w = (end - x) as f32 * cell;
            line = line.child(el().size(span_w, cell).fill(if is_dark {
                Color::BLACK
            } else {
                Color::WHITE
            }));
            x = end;
        }
        rows_col = rows_col.child(line);
    }

    row()
        .padding(quiet)
        .radius(16.0)
        .continuous_corners()
        .fill(Color::WHITE)
        .border(1.0, t.line)
        .child(rows_col)
}
