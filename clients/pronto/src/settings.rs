use crate::Product;
#[cfg(any(target_os = "macos", test))]
use crate::app_icon::AppIconStyle;
#[cfg(any(target_os = "macos", test))]
use feed_ui::SidebarAction;
use feed_ui::{
    ClientServices, Modal, Route, State, Theme, Viewport,
    components::{dialog_shell, qr_card, rule},
    glyphs,
};
#[cfg(any(target_os = "macos", test))]
use rune::Color;
use rune::{El, col, el, icon, row, text};

pub const MAC_DOWNLOAD_URL: &str = "https://pronto.ooo/download";
pub const IOS_TESTFLIGHT_URL: &str = "https://testflight.apple.com/join/MqxUvxr3";

#[cfg(any(target_os = "macos", test))]
pub fn sidebar_action(product: &Product) -> Option<SidebarAction> {
    let update = product.available_update.as_ref()?;
    let ver = update.version.clone();
    let (row_label, a11y_label) = match &product.update_install {
        crate::app_update::UpdateInstallState::Downloading => {
            ("Downloading…", "Downloading Pronto update".to_owned())
        }
        crate::app_update::UpdateInstallState::Ready => {
            ("Restart now", format!("Restart to use Pronto {ver}"))
        }
        crate::app_update::UpdateInstallState::Failed(_) => {
            ("Retry update", "Retry downloading the update".to_owned())
        }
        crate::app_update::UpdateInstallState::Installing => (
            "Restarting…",
            "Installing Pronto update and restarting".to_owned(),
        ),
        _ => (
            "Update",
            if ver.is_empty() {
                "Update and restart Pronto".to_owned()
            } else {
                format!("Update and restart Pronto {ver}")
            },
        ),
    };
    Some(SidebarAction {
        id: "update",
        label: row_label,
        description: a11y_label,
        icon: &glyphs::UPDATE,
        run: crate::app_update::install_update,
    })
}

pub fn sections(product: &Product, mut page: El, s: &State, t: &Theme, g: f32) -> El {
    #[cfg(any(target_os = "macos", test))]
    if cfg!(target_os = "macos") {
        let icon_option = |key: &str, style: AppIconStyle, title: &str, subtitle: &str| {
            let on = product.icon == style;
            let (tile_bg, tile_fg, tile_border) = match style {
                AppIconStyle::Light => (
                    Color::WHITE,
                    Color::p3(0.04, 0.04, 0.05),
                    Color::BLACK.alpha(0.12),
                ),
                AppIconStyle::Dark => (
                    Color::p3(0.055, 0.055, 0.065),
                    Color::WHITE,
                    Color::WHITE.alpha(0.18),
                ),
                AppIconStyle::Next => (
                    Color::p3(0.055, 0.525, 0.980),
                    Color::WHITE,
                    Color::WHITE.alpha(0.22),
                ),
            };
            let notice = format!("App icon set to {title}");
            row()
                .key(key.to_owned())
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .padding(14.0)
                .gap(12.0)
                .center_y()
                .radius(14.0)
                .continuous_corners()
                .fill(if on { t.raised } else { Color::TRANSPARENT })
                .hover_fill(t.hover)
                .border(if on { 1.5 } else { 1.0 }, if on { t.text } else { t.line })
                .role("radio")
                .label(format!("App icon: {title}"))
                .checked(on)
                .focusable(true)
                .on_press(move |s: &mut State| {
                    crate::product(s).icon = style;
                    crate::app_icon::save(style);
                    crate::app_icon::apply(style);
                    s.show_notice(notice.clone());
                })
                .child(
                    row()
                        .size(44.0, 44.0)
                        .radius(11.0)
                        .continuous_corners()
                        .center()
                        .fill(tile_bg)
                        .border(1.0, tile_border)
                        .child(icon(&crate::LOGO, 42.0).color(tile_fg)),
                )
                .child(
                    col()
                        .grow(1.0)
                        .shrink()
                        .min_w(0.0)
                        .gap(2.0)
                        .child(
                            text(title.to_owned())
                                .font(t.ty.small_strong)
                                .color(t.text)
                                .truncate(),
                        )
                        .child(
                            text(subtitle.to_owned())
                                .font(t.ty.tiny)
                                .color(t.muted)
                                .truncate(),
                        ),
                )
                .child(if on {
                    icon(&glyphs::CHECK, 16.0).color(t.text)
                } else {
                    el()
                })
        };

        let mut icon_choices = row().w_full().gap(10.0);
        if crate::app_icon::is_next_channel() {
            icon_choices = icon_choices.child(icon_option(
                "settings/icon/next",
                AppIconStyle::Next,
                "Pronto Next",
                "White on blue",
            ));
        }
        icon_choices = icon_choices
            .child(icon_option(
                "settings/icon/light",
                AppIconStyle::Light,
                "Black on white",
                "Classic light tile",
            ))
            .child(icon_option(
                "settings/icon/dark",
                AppIconStyle::Dark,
                "White on black",
                "Obsidian dark tile",
            ));

        let app_icon_section = col()
            .w_full()
            .px(g)
            .py(18.0)
            .gap(12.0)
            .child(
                col()
                    .gap(2.0)
                    .child(text("App Icon").font(t.ty.body_strong).color(t.text))
                    .child(
                        text("Switch the Dock and app switcher icon.")
                            .font(t.ty.small)
                            .color(t.muted),
                    ),
            )
            .child(icon_choices);
        page = page.child(app_icon_section).child(rule(t));
    }

    if s.mac_channels.supported
        && let Some(feed) = &s.feed
    {
        let host_title = match &s.mac_channels.local_host_name {
            Some(name) if !name.is_empty() => format!("This Mac · {name}"),
            _ => "This Mac".to_owned(),
        };
        let mut ch_list = col()
            .w_full()
            .radius(14.0)
            .continuous_corners()
            .clip_rounded(14.0)
            .border(1.0, t.line);
        let local_channels: Vec<_> = feed
            .channels
            .iter()
            .filter(|ch| ch.kind == "imessage" || ch.kind == "whatsapp")
            .collect();
        for (idx, ch) in local_channels.iter().enumerate() {
            if idx > 0 {
                ch_list = ch_list.child(rule(t));
            }
            let running = s.mac_channels.is_running_locally(&ch.id);
            let cid = ch.id.clone();
            let glyph = if ch.kind == "imessage" {
                &glyphs::IMESSAGE
            } else {
                &glyphs::WHATSAPP
            };
            ch_list = ch_list.child(
                row()
                    .key(format!("settings/channel/{}", ch.id))
                    .w_full()
                    .h(50.0)
                    .px(14.0)
                    .gap(12.0)
                    .center_y()
                    .hover_fill(t.hover)
                    .role("button")
                    .label(format!("Open {} channel settings", ch.name))
                    .focusable(true)
                    .on_press(move |s: &mut State| s.go(Route::Channel(cid.clone())))
                    .child(icon(glyph, 20.0).color(t.text))
                    .child(
                        col()
                            .grow(1.0)
                            .shrink()
                            .min_w(0.0)
                            .gap(1.0)
                            .child(
                                text(ch.name.clone())
                                    .font(t.ty.small_strong)
                                    .color(t.text)
                                    .truncate(),
                            )
                            .child(
                                row()
                                    .gap(6.0)
                                    .center_y()
                                    .child(el().size(7.0, 7.0).radius(3.5).fill(if running {
                                        t.success
                                    } else {
                                        t.muted.alpha(0.45)
                                    }))
                                    .child(
                                        text(if running {
                                            "Running on this Mac"
                                        } else {
                                            "Not running on this Mac"
                                        })
                                        .font(t.ty.tiny)
                                        .color(t.muted),
                                    ),
                            ),
                    )
                    .child(icon(&glyphs::FORWARD, 16.0).color(t.muted)),
            );
        }
        let mut mac_section = col().w_full().px(g).py(18.0).gap(12.0).child(
            col()
                .gap(2.0)
                .child(text(host_title).font(t.ty.body_strong).color(t.text))
                .child(
                    text("The menu bar icon shows unread notifications and live channel status.")
                        .font(t.ty.small)
                        .color(t.muted),
                ),
        );
        if !local_channels.is_empty() {
            mac_section = mac_section.child(ch_list);
        }
        page = page.child(mac_section).child(rule(t));
    }

    if cfg!(target_arch = "wasm32")
        && let Some(render) = product.downloads()
    {
        let apps_section = col()
            .w_full()
            .px(g)
            .py(18.0)
            .gap(12.0)
            .child(
                col()
                    .gap(2.0)
                    .child(text("Native apps").font(t.ty.body_strong).color(t.text))
                    .child(
                        text("Use Pronto natively on macOS and iPhone.")
                            .font(t.ty.small)
                            .color(t.muted),
                    ),
            )
            .child(
                row()
                    .key("settings/native-app")
                    .w_full()
                    .h(48.0)
                    .px(14.0)
                    .gap(12.0)
                    .center_y()
                    .radius(14.0)
                    .continuous_corners()
                    .fill(t.raised)
                    .hover_fill(t.hover)
                    .border(1.0, t.line)
                    .role("button")
                    .label("Download Pronto for Mac and iPhone")
                    .focusable(true)
                    .on_press(move |s: &mut State| {
                        s.modal = Some(Modal::Client(render));
                    })
                    .child(icon(&glyphs::DOWNLOAD, 18.0).color(t.text))
                    .child(
                        text("Get Pronto for Mac & iPhone")
                            .font(t.ty.small_strong)
                            .color(t.text)
                            .grow(1.0),
                    )
                    .child(icon(&glyphs::FORWARD, 16.0).color(t.muted)),
            );
        page = page.child(apps_section).child(rule(t));
    }

    #[cfg(any(target_os = "ios", test))]
    if let Some(update) = &product.ios_update {
        let ver = update.version.clone();
        let tf_url = update.url.clone();
        page = page
            .child(
                col().w_full().px(g).py(16.0).child(
                    row()
                        .key("settings/ios-update")
                        .w_full()
                        .px(14.0)
                        .py(12.0)
                        .gap(12.0)
                        .center_y()
                        .radius(14.0)
                        .continuous_corners()
                        .fill(t.raised)
                        .hover_fill(t.hover)
                        .border(1.0, t.line)
                        .role("button")
                        .label(format!("Update to Pronto {ver} in TestFlight"))
                        .focusable(true)
                        .on_press_tx(move |_: &mut State, tx| {
                            tx.open_url(&tf_url).ok();
                        })
                        .child(icon(&glyphs::UPDATE, 18.0).color(t.text))
                        .child(
                            col()
                                .grow(1.0)
                                .shrink()
                                .min_w(0.0)
                                .gap(2.0)
                                .child(
                                    text("Update in TestFlight")
                                        .font(t.ty.small_strong)
                                        .color(t.text),
                                )
                                .child(
                                    text(format!("Pronto {ver} is available"))
                                        .font(t.ty.tiny)
                                        .color(t.muted),
                                ),
                        )
                        .child(icon(&glyphs::EXTERNAL, 15.0).color(t.muted)),
                ),
            )
            .child(rule(t));
    }

    #[cfg(any(target_os = "macos", test))]
    if let Some(update) = &product.available_update {
        let ver = update.version.clone();
        let (title_text, subtitle, cta_text) = match &product.update_install {
            crate::app_update::UpdateInstallState::Downloading => (
                "Downloading update",
                if ver.is_empty() {
                    "Downloading the latest update…".to_owned()
                } else {
                    format!("Pronto {ver} will install on your next restart.")
                },
                "Downloading…",
            ),
            crate::app_update::UpdateInstallState::Ready => (
                "Update ready",
                format!("Pronto {ver} will install the next time you open the app."),
                "Restart now",
            ),
            crate::app_update::UpdateInstallState::Installing => (
                "Installing update",
                "Replacing app bundle and restarting Pronto…".to_owned(),
                "Restarting…",
            ),
            crate::app_update::UpdateInstallState::Failed(err) => {
                ("Update failed", err.clone(), "Retry")
            }
            crate::app_update::UpdateInstallState::Idle => (
                "Update available",
                if ver.is_empty() {
                    "A newer version of Pronto is ready to install.".to_owned()
                } else {
                    format!("Pronto {ver} is ready to install and restart.")
                },
                "Update & restart",
            ),
        };
        page = page.child(
            col().w_full().px(g).pt(18.0).child(
                row()
                    .key("settings/update")
                    .w_full()
                    .px(14.0)
                    .py(12.0)
                    .gap(12.0)
                    .center_y()
                    .radius(14.0)
                    .continuous_corners()
                    .fill(t.raised)
                    .hover_fill(t.hover)
                    .border(1.0, t.line)
                    .role("button")
                    .label(if ver.is_empty() {
                        "Update and restart Pronto".to_owned()
                    } else {
                        format!("Update and restart Pronto {ver}")
                    })
                    .focusable(true)
                    .on_press(|s: &mut State| {
                        crate::app_update::install_update(s);
                    })
                    .child(icon(&glyphs::UPDATE, 19.0).color(t.link))
                    .child(
                        col()
                            .grow(1.0)
                            .shrink()
                            .min_w(0.0)
                            .gap(1.0)
                            .child(text(title_text).font(t.ty.small_strong).color(t.text))
                            .child(text(subtitle).font(t.ty.tiny).color(t.muted).truncate()),
                    )
                    .child(
                        row()
                            .h(30.0)
                            .px(12.0)
                            .radius(15.0)
                            .center()
                            .fill(if product.update_install.is_busy() {
                                t.hover
                            } else {
                                t.text
                            })
                            .child(text(cta_text).font(t.ty.tiny).color(
                                if product.update_install.is_busy() {
                                    t.muted
                                } else {
                                    t.canvas
                                },
                            )),
                    ),
            ),
        );
    }
    page
}

pub fn native_app_dialog(t: &Theme, vp: Viewport) -> El {
    let mac_card = row()
        .w_full()
        .padding(16.0)
        .gap(14.0)
        .center_y()
        .radius(16.0)
        .continuous_corners()
        .fill(t.canvas)
        .border(1.0, t.line)
        .child(
            row()
                .size(42.0, 42.0)
                .radius(12.0)
                .continuous_corners()
                .center()
                .fill(t.raised)
                .child(icon(&glyphs::MAC, 22.0).color(t.text)),
        )
        .child(
            col()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .gap(2.0)
                .child(text("Pronto for Mac").font(t.ty.name).color(t.text))
                .child(
                    text("macOS 14+ · Native app with built-in iMessage & WhatsApp channels")
                        .font(t.ty.small)
                        .color(t.muted)
                        .wrap(),
                ),
        )
        .child(
            row()
                .key("native-app/download-mac")
                .h(36.0)
                .px(14.0)
                .gap(7.0)
                .center()
                .radius(10.0)
                .continuous_corners()
                .fill(t.text)
                .role("button")
                .label("Download Pronto for Mac")
                .focusable(true)
                .on_press_tx(|s: &mut State, tx| {
                    tx.open_url(MAC_DOWNLOAD_URL).ok();
                    s.show_notice("Opening Pronto for Mac download…");
                })
                .child(icon(&glyphs::DOWNLOAD, 15.0).color(t.canvas))
                .child(text("Download").font(t.ty.small_strong).color(t.canvas)),
        );

    let ios_header = row()
        .w_full()
        .gap(14.0)
        .center_y()
        .child(
            row()
                .size(42.0, 42.0)
                .radius(12.0)
                .continuous_corners()
                .center()
                .fill(t.raised)
                .child(icon(&glyphs::PHONE, 22.0).color(t.text)),
        )
        .child(
            col()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .gap(2.0)
                .child(text("Pronto for iOS").font(t.ty.name).color(t.text))
                .child(
                    text("iPhone & iPad via TestFlight · Includes iOS Share Extension")
                        .font(t.ty.small)
                        .color(t.muted)
                        .wrap(),
                ),
        )
        .child(
            row()
                .key("native-app/download-ios")
                .h(36.0)
                .px(14.0)
                .gap(7.0)
                .center()
                .radius(10.0)
                .continuous_corners()
                .fill(t.raised)
                .border(1.0, t.line)
                .role("button")
                .label("Download Pronto for iOS on TestFlight")
                .focusable(true)
                .on_press_tx(|s: &mut State, tx| {
                    tx.open_url(IOS_TESTFLIGHT_URL).ok();
                    s.show_notice("Opening Pronto on TestFlight…");
                })
                .child(icon(&glyphs::DOWNLOAD, 15.0).color(t.text))
                .child(text("TestFlight").font(t.ty.small_strong).color(t.text)),
        );

    let ios_qr = row()
        .w_full()
        .pt(12.0)
        .gap(14.0)
        .center_y()
        .border_sides([1.0, 0.0, 0.0, 0.0], t.line)
        .child(qr_card(IOS_TESTFLIGHT_URL, 96.0, t))
        .child(
            col()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .gap(4.0)
                .child(
                    text("Scan with your iPhone")
                        .font(t.ty.small_strong)
                        .color(t.text),
                )
                .child(
                    text("Point your camera at this QR code to open the Pronto TestFlight invite directly on iOS.")
                        .font(t.ty.small)
                        .color(t.muted)
                        .wrap(),
                ),
        );

    let ios_card = col()
        .w_full()
        .padding(16.0)
        .gap(12.0)
        .radius(16.0)
        .continuous_corners()
        .fill(t.canvas)
        .border(1.0, t.line)
        .child(ios_header)
        .child(ios_qr);

    let body = col()
        .w_full()
        .gap(12.0)
        .child(
            text("Download Pronto natively on Mac or iPhone. Sign in with Zo on either device or pair with a one-time approval code.")
                .font(t.ty.small)
                .color(t.muted)
                .wrap(),
        )
        .child(mac_card)
        .child(ios_card);

    dialog_shell("Native app", 500.0, vp, t, body, None)
}
