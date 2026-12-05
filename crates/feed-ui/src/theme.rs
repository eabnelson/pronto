//! Zo Feed's look: the colours, type and sizes every screen takes, light and dark.
//!
//! The values carry over the web app's (apps/web/src/components/studio/ui/tokens.module.css),
//! so the Rune clients and the legacy web UI can be compared side by side.

use rune::color::hex;
use rune::{Color, TextStyle};
use rune_kit::{Kit, PaletteSeed};

#[derive(Clone, Debug)]
pub struct Theme {
    pub dark: bool,
    /// The page behind everything.
    pub canvas: Color,
    /// Cards, the composer and sheets.
    pub surface: Color,
    /// Chips, poll bars and pressed rows.
    pub raised: Color,
    pub text: Color,
    pub muted: Color,
    pub line: Color,
    pub link: Color,
    pub liked: Color,
    pub hover: Color,
    pub kit: Kit,
    pub ty: Type,
    pub size: Sizes,
}

/// The type scale: the web's 15 / 21 body, with the rest stepped from it.
#[derive(Clone, Copy, Debug)]
pub struct Type {
    pub body: TextStyle,
    pub body_strong: TextStyle,
    pub small: TextStyle,
    pub small_strong: TextStyle,
    pub title: TextStyle,
    pub large_title: TextStyle,
    pub section: TextStyle,
}

#[derive(Clone, Copy, Debug)]
pub struct Sizes {
    /// The feed column's widest.
    pub column: f32,
    pub sidebar: f32,
    pub avatar: f32,
    pub gutter: f32,
    /// At this window width and wider the sidebar shows; narrower, a tab bar does.
    pub wide_from: f32,
}

fn color(s: &str) -> Color {
    hex(s).unwrap_or(Color::BLACK)
}

impl Theme {
    pub fn new(dark: bool) -> Theme {
        let (canvas, surface, raised, text, muted, line, link) = if dark {
            (
                "#101010", "#181818", "#262626", "#f3f5f7", "#969696", "#282828", "#18a3fe",
            )
        } else {
            (
                "#ffffff", "#ffffff", "#f1f1f1", "#101010", "#727272", "#e6e6e6", "#0075cf",
            )
        };
        let (canvas, text, link) = (color(canvas), color(text), color(link));
        let mut kit = Kit::from_palette(PaletteSeed {
            bg: canvas,
            fg: text,
            accent: link,
        });
        let body = TextStyle {
            size: 15.0,
            weight: 400.0,
            line_height: 21.0,
            ..kit.ty.body
        };
        let ty = Type {
            body,
            body_strong: TextStyle {
                weight: 600.0,
                ..body
            },
            small: TextStyle {
                size: 13.0,
                line_height: 18.0,
                ..body
            },
            small_strong: TextStyle {
                size: 13.0,
                line_height: 18.0,
                weight: 600.0,
                ..body
            },
            title: TextStyle {
                size: 17.0,
                line_height: 22.0,
                weight: 700.0,
                ..body
            },
            large_title: TextStyle {
                size: 22.0,
                line_height: 28.0,
                weight: 700.0,
                tracking: -0.4,
                ..body
            },
            section: TextStyle {
                size: 12.0,
                line_height: 16.0,
                weight: 600.0,
                ..body
            },
        };
        kit.ty.body = body;
        kit.ty.ui = TextStyle {
            size: 14.0,
            line_height: 20.0,
            ..body
        };
        kit.ty.ui_medium = TextStyle {
            weight: 600.0,
            ..kit.ty.ui
        };
        Theme {
            dark,
            canvas,
            surface: color(surface),
            raised: color(raised),
            text,
            muted: color(muted),
            line: color(line),
            link,
            liked: color("#ff3040"),
            hover: if dark {
                Color::WHITE.alpha(0.06)
            } else {
                Color::BLACK.alpha(0.04)
            },
            kit,
            ty,
            size: Sizes {
                column: 640.0,
                sidebar: 240.0,
                avatar: 36.0,
                gutter: 20.0,
                wide_from: 760.0,
            },
        }
    }

    /// A steady colour for someone without a picture, picked from their id.
    pub fn avatar_color(&self, id: &str) -> Color {
        let hash = id.bytes().fold(2_166_136_261u32, |h, b| {
            (h ^ u32::from(b)).wrapping_mul(16_777_619)
        });
        let hue = (hash % 360) as f32;
        if self.dark {
            rune::oklch(0.56, 0.11, hue)
        } else {
            rune::oklch(0.66, 0.12, hue)
        }
    }
}
