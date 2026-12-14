//! Zo Feed's look: the colours, type and sizes every screen takes, light and dark.
//!
//! The values originated in the web theme and are shared across all Rune clients.

use rune::color::hex;
use rune::{Color, Span, TextStyle};
use rune_kit::{Kit, PaletteSeed};

#[derive(Clone, Debug)]
pub struct Theme {
    pub dark: bool,
    /// The page behind everything, and the feed panel.
    pub canvas: Color,
    /// Sheets and menus.
    pub surface: Color,
    /// Hover and selected rows, chips, poll choices, neutral avatars.
    pub raised: Color,
    pub text: Color,
    pub muted: Color,
    pub line: Color,
    pub link: Color,
    pub liked: Color,
    /// Count badges and the update dot.
    pub badge: Color,
    /// The verified mark and a chosen poll answer.
    pub accent: Color,
    /// Subtle pill fill behind @mentions and #tags.
    pub mention_bg: Color,
    pub mention_hover: Color,
    /// Semantic tones for approvals, status pills and destructive buttons.
    pub success: Color,
    pub warning: Color,
    pub danger: Color,
    /// A row under the pointer in a list (Activity).
    pub hover: Color,
    /// Backdrop behind dialogs and drawers.
    pub scrim: Color,
    pub kit: Kit,
    pub ty: Type,
    pub size: Sizes,
}

/// The web's type: 15 / 21 body in the system font, names at 650, titles at 20 / 600.
#[derive(Clone, Copy, Debug)]
pub struct Type {
    pub body: TextStyle,
    /// A Post's author, a Space in a heading.
    pub name: TextStyle,
    pub body_strong: TextStyle,
    /// Times and counts beside a name.
    pub meta: TextStyle,
    pub small: TextStyle,
    pub small_strong: TextStyle,
    /// A screen's title in the header.
    pub title: TextStyle,
    /// The workspace's name beside the mark.
    pub brand: TextStyle,
    pub large_title: TextStyle,
    /// "Recent Spaces", "Your agents".
    pub section: TextStyle,
    /// A sidebar item's label.
    pub nav: TextStyle,
    pub badge: TextStyle,
    /// A widget's footer ("2 votes").
    pub tiny: TextStyle,
}

#[derive(Clone, Copy, Debug)]
pub struct Sizes {
    /// The feed column.
    pub column: f32,
    /// The sidebar when it opens.
    pub sidebar: f32,
    /// The sidebar's icon rail, always there on a wide window.
    pub rail: f32,
    pub avatar: f32,
    /// Space beside a Post's avatar and text: the web's `--post-gutter`.
    pub gutter: f32,
    pub header: f32,
    /// The "Recently used" column beside the feed.
    pub recent: f32,
    /// At this window width and wider the rail shows; narrower, the phone layout does.
    pub wide_from: f32,
    /// At this width and wider "Recently used" shows beside the feed.
    pub recent_from: f32,
}

impl Type {
    /// A selected sidebar item's label.
    pub fn nav_strong(&self) -> TextStyle {
        TextStyle {
            weight: 600.0,
            ..self.nav
        }
    }
}

fn color(s: &str) -> Color {
    hex(s).unwrap_or(Color::BLACK)
}

impl Theme {
    pub fn mention_span(&self, start: usize, end: usize) -> Span {
        Span::new(start, end)
            .color(self.link)
            .weight(500.0)
            .bg(self.mention_bg, 3.0)
    }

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
        let with = |size: f32, line_height: f32, weight: f32| TextStyle {
            size,
            line_height,
            weight,
            ..body
        };
        let ty = Type {
            body,
            name: with(15.0, 21.0, 650.0),
            body_strong: with(15.0, 21.0, 600.0),
            meta: with(14.0, 21.0, 400.0),
            small: with(13.0, 18.0, 400.0),
            small_strong: with(13.0, 18.0, 600.0),
            title: with(20.0, 26.0, 600.0),
            brand: TextStyle {
                tracking: -0.5,
                italic: true,
                ..with(20.0, 26.0, 600.0)
            },
            large_title: TextStyle {
                tracking: -0.4,
                ..with(22.0, 28.0, 700.0)
            },
            section: with(14.0, 19.0, 600.0),
            nav: with(15.0, 32.0, 400.0),
            badge: with(11.5, 14.0, 700.0),
            tiny: with(11.0, 16.0, 400.0),
        };
        kit.ty.body = body;
        kit.ty.ui = with(14.0, 20.0, 400.0);
        kit.ty.ui_medium = with(14.0, 20.0, 600.0);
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
            badge: color("#e5484d"),
            accent: color("#0095f6"),
            mention_bg: Theme::mix(link, if dark { 0.14 } else { 0.10 }, canvas),
            mention_hover: Theme::mix(link, if dark { 0.24 } else { 0.17 }, canvas),
            success: color(if dark { "#22c55e" } else { "#15803d" }),
            warning: color(if dark { "#f59e0b" } else { "#b45309" }),
            danger: color(if dark { "#f87171" } else { "#dc2626" }),
            hover: if dark {
                Color::WHITE.alpha(0.08)
            } else {
                Color::BLACK.alpha(0.04)
            },
            scrim: Color::BLACK.alpha(if dark { 0.62 } else { 0.42 }),
            kit,
            ty,
            size: Sizes {
                column: 640.0,
                sidebar: 272.0,
                rail: 72.0,
                avatar: 36.0,
                gutter: 24.0,
                header: if cfg!(target_arch = "wasm32") {
                    56.0
                } else {
                    72.0
                },
                recent: 340.0,
                wide_from: 701.0,
                recent_from: 1152.0,
            },
        }
    }

    /// A chosen avatar colour by its name in the web's palette (avatar-options.ts), with the
    /// ink drawn on it. `None` (or an unknown name) is "neutral": raised, with a hairline ring.
    pub fn avatar_colors(&self, name: Option<&str>) -> (Color, Color, Option<Color>) {
        let chosen = match name.unwrap_or("neutral") {
            "slate" => "#475569",
            "red" => "#DC2626",
            "orange" => "#EA580C",
            "amber" => "#D97706",
            "lime" => "#65A30D",
            "green" => "#16A34A",
            "teal" => "#0D9488",
            "sky" => "#0284C7",
            "blue" => "#2563EB",
            "indigo" => "#4F46E5",
            "purple" => "#9333EA",
            "pink" => "#DB2777",
            _ => return (self.raised, self.text, Some(self.line)),
        };
        (color(chosen), Color::WHITE, None)
    }

    /// The web's `color-mix(in srgb, a p%, b)`.
    pub fn mix(a: Color, p: f32, b: Color) -> Color {
        // CSS mixes the encoded values; Rune's colours are linear.
        use rune::color::{srgb_decode, srgb_encode};
        let m = |x: f32, y: f32| srgb_decode(srgb_encode(x) * p + srgb_encode(y) * (1.0 - p));
        Color {
            r: m(a.r, b.r),
            g: m(a.g, b.g),
            b: m(a.b, b.b),
            a: 1.0,
        }
    }
}
