//! The frame around the screens, matching the web's studio-app layout:
//! - Wide (from 701 pt): 68 pt icon rail opening to 230 pt on hover (with brand, workspace
//!   switcher, settings, primary & directory nav groups, Recent Spaces, Your agents, Your apps),
//!   centered 640 pt feed column with contextual header controls (Latest/Topics menu, Space
//!   notification bell, Activity All/Unread + Mark all read, + New space), and from 1152 pt
//!   "Active Spaces" beside it.
//! - Narrow: top bar with menu/back, title/controls and your avatar, plus five-tab bottom bar.
//! - Overlays: modals (Composer, Move, Delete, Likes, Space/Topic editors, Media lightbox) and toasts.

use feed_model::FeedState;
use rune::color::hex;
use rune::{
    Color, Curve, Cx, Drag, Easing, El, Haptic, Icon, Key, KeyEvent, Path, Phase, ScrollSpec,
    Shape, Spring, SwipeEdge, TextStyle, Transition, Tx, col, el, icon, row, text,
};

use crate::avatar::avatar;
use crate::link::{self, Link};
use crate::modals::{self, SpaceEditorState};
use crate::screens;
use crate::{
    ActivityFilter, Appearance, DeckColumn, FeedColumn, Modal, Route, State, Theme, glyphs,
};

#[cfg(target_arch = "wasm32")]
const DESKTOP_TOP_INSET: f32 = 0.0;
#[cfg(not(target_arch = "wasm32"))]
const DESKTOP_TOP_INSET: f32 = 16.0;

pub fn app(s: &State, cx: &mut Cx<State>, t: &Theme) -> El {
    let (width, height) = cx.window_size();
    let [top, _, bottom, _] = cx.safe_area();
    let keyboard = cx.keyboard_inset();
    let Some(feed) = &s.feed else {
        return status(
            s,
            t,
            height,
            top,
            bottom,
            keyboard,
            cx.is_reduced_motion() || cx.system_reduced_motion(),
        );
    };
    let wide_layout = width >= t.size.wide_from;
    let wide_top = top + DESKTOP_TOP_INSET;
    let layout = s.layout;
    let page = if layout.navigation == crate::Navigation::Stack {
        let mut frame = col()
            .w_full()
            .h_full()
            .pt(wide_top)
            .pb(keyboard.max(bottom));
        if let Link::Offline(why) = &s.link {
            frame = frame.child(offline_banner(why, t));
        }
        if s.route == Route::Feed && s.active_topic.is_none() {
            frame.child((layout.home)(s, feed, t, width))
        } else {
            let title = match &s.route {
                Route::Thread(_) => "Thread",
                Route::Settings => "Settings",
                Route::Search => "Search",
                Route::Activity => "Activity",
                Route::Contacts => "Contacts",
                Route::Spaces => "Spaces",
                _ => layout.name,
            };
            frame
                .child(
                    row()
                        .w_full()
                        .center_y()
                        .gap(8.0)
                        .px(10.0)
                        .h(54.0)
                        .border_sides([0., 0., 1., 0.], t.line)
                        .child(
                            icon_button("client/back", &glyphs::BACK, "Back", t).on_press(
                                |s: &mut State| {
                                    if s.back.is_empty() {
                                        s.select_topic(None);
                                        s.go(Route::Feed)
                                    } else {
                                        s.go_back()
                                    }
                                },
                            ),
                        )
                        .child(text(title).color(t.text).font(t.ty.title)),
                )
                .child(
                    col()
                        .key(format!("client/screen/{:?}", s.route))
                        .w_full()
                        .grow(1.)
                        .min_h(0.)
                        .scroll(ScrollSpec::default())
                        .child(screens::screen(s, feed, t, width).pb(24.)),
                )
        }
    } else if wide_layout {
        wide(s, feed, t, width, wide_top, keyboard)
    } else {
        phone(s, feed, t, width, height, top, bottom, keyboard)
    };
    let mut frame = row()
        .w_full()
        .h_full()
        .fill(t.canvas)
        .on_paste_content(crate::composer::handle_root_paste)
        .child(page);
    if s.accepts_composer_drop() {
        frame = frame
            .on_drop_hover(|s: &mut State, over, _| {
                if let Some(c) = &mut s.composer {
                    c.drop_hover = over;
                }
            })
            .on_drop_file_handles(|s: &mut State, files, _| {
                if let Some(c) = &mut s.composer {
                    c.drop_hover = false;
                }
                crate::composer::attach_file_handles(s, files);
            });
    }
    if wide_layout && s.modal.is_none() {
        if s.settings_open {
            frame = frame.child(settings_popover(s, t, wide_top));
        } else if s.workspace_menu_open {
            frame = frame.child(workspace_popover(s, t, wide_top));
        } else if let Some(col_idx) = s.add_column_menu {
            let anchor_key = if col_idx == 0 {
                "header/add-column".to_owned()
            } else if let Some(col) = s.extra_columns.get(col_idx - 1) {
                format!("deck/extra/{}/add", col.id)
            } else {
                "header/add-column".to_owned()
            };
            let anchor = cx.window_layout(&anchor_key);
            frame = frame.child(add_column_popover(
                s, feed, t, width, height, wide_top, col_idx, anchor,
            ));
        }
    }
    #[cfg(target_os = "macos")]
    if s.space_notif_open && s.modal.is_none() {
        let bell = match s.route {
            Route::Profile(_) => "space/notif-btn",
            _ => "topic/notif-btn",
        };
        if let Some(anchor) = cx.window_layout(bell)
            && let Some(list) = active_notif_list(s, feed, t)
        {
            frame = frame.child(notif_popover(list, t, width, height, anchor));
        }
    }
    if s.profile_filter_open
        && s.modal.is_none()
        && let Route::Profile(id) = &s.route
        && let Some(space) = feed.actor(id).filter(|a| a.is_space())
    {
        frame = frame.child(screens::profile_filter_menu(s, feed, space, t, width));
    }
    if s.feed_menu_open && s.route == Route::Feed && s.modal.is_none() {
        let menu_top = if wide_layout { wide_top } else { top };
        let anchor = if wide_layout {
            cx.window_layout("header/feed-menu")
        } else {
            None
        };
        frame = frame.child(feed_menu_popover(s, feed, t, width, menu_top, anchor));
    }
    if s.post_menu.is_some() && s.modal.is_none() {
        frame = frame.child(crate::post::post_menu_overlay(s, t, width));
    }
    let vp = modals::Viewport {
        width,
        height,
        top,
        bottom,
        keyboard,
    };
    if s.modal.is_none()
        && s.reply.as_ref().is_some_and(|r| r.open)
        && let Some(pop) =
            crate::composer::reply_suggestions_overlay(s, feed, t, vp, cx.caret("reply/input"))
    {
        frame = frame.child(pop);
    }
    if s.modal.is_some() {
        let composer_caret = if matches!(s.modal, Some(Modal::Composer)) {
            cx.caret("composer/input")
        } else {
            None
        };
        if matches!(s.modal, Some(Modal::Composer)) && width < t.size.wide_from {
            frame = frame.child(modals::phone_sheet_scrim(t));
        }
        frame = frame.child(modals::overlay(s, feed, t, vp, composer_caret));
    }
    if s.media_menu.is_some() {
        frame = frame.child(crate::media_copy::overlay(s, t, vp));
    }
    if let Some(notice) = &s.notice {
        frame = frame.child(toast(notice, t, width, top));
    }
    frame
}

fn wide(s: &State, feed: &FeedState, t: &Theme, width: f32, top: f32, keyboard: f32) -> El {
    let rail = t.size.rail;
    let multi = !s.extra_columns.is_empty();
    let main = if multi {
        let available = (width - rail).max(320.0);
        let gap = 18.0;
        let half_gap = gap * 0.5;
        let count = 1 + s.extra_columns.len();
        let per_col = (available - 48.0 - (count.saturating_sub(1) as f32) * gap) / (count as f32);
        let col_w = per_col.clamp(420.0, 560.0).min(available - 48.0).max(320.0);
        let content_w = count as f32 * col_w + (count.saturating_sub(1)) as f32 * gap;
        let side_pad = ((available - content_w) / 2.0).max(24.0);
        let mut track = row()
            .key("deck/track")
            .h_full()
            .child(
                el().key("deck/pad-left")
                    .w(side_pad)
                    .h_full()
                    .hit()
                    .wheel_scrolls("panel/scroll"),
            )
            .child(
                col()
                    .key("column")
                    .w(col_w)
                    .h_full()
                    .hit()
                    .wheel_scrolls("panel/scroll")
                    .child(header(s, feed, t, top))
                    .child(panel(s, feed, t, keyboard, col_w, width)),
            );
        let mut prev_scroll_key = "panel/scroll".to_owned();
        for (i, col_item) in s.extra_columns.iter().enumerate() {
            let next_scroll_key = extra_column_scroll_key(col_item.id);
            track = track
                .child(
                    el().key(format!("deck/gap/{i}/left"))
                        .w(half_gap)
                        .h_full()
                        .hit()
                        .wheel_scrolls(prev_scroll_key),
                )
                .child(
                    el().key(format!("deck/gap/{i}/right"))
                        .w(half_gap)
                        .h_full()
                        .hit()
                        .wheel_scrolls(next_scroll_key.clone()),
                )
                .child(extra_column(
                    s, feed, col_item, i + 1, col_w, t, top, keyboard,
                ));
            prev_scroll_key = next_scroll_key;
        }
        track = track.child(
            el().key("deck/pad-right")
                .w(side_pad)
                .h_full()
                .hit()
                .wheel_scrolls(prev_scroll_key),
        );
        row()
            .w_full()
            .h_full()
            .child(
                el().key("deck/rail-spacer")
                    .w(rail)
                    .h_full()
                    .hit()
                    .wheel_scrolls("panel/scroll"),
            )
            .child(
                row()
                    .key("deck/scroll")
                    .grow(1.0)
                    .min_w(0.0)
                    .h_full()
                    .scroll_x()
                    .child(track),
            )
    } else {
        let recent = width >= t.size.recent_from;
        let column = t.size.column.min(width - rail - 48.0);
        let group = column + if recent { 24.0 + t.size.recent } else { 0.0 };
        let left = ((width - column) / 2.0)
            .min(width - 24.0 - group)
            .max(rail + 24.0);
        let mut single = row()
            .key("single/viewport")
            .w_full()
            .h_full()
            .hit()
            .wheel_scrolls("panel/scroll")
            .child(el().w(left).h_full())
            .child(
                col()
                    .key("column")
                    .w(column)
                    .h_full()
                    .child(header(s, feed, t, top))
                    .child(panel(s, feed, t, keyboard, column, width)),
            );
        if recent {
            single = single.child(col().h_full().child(recently_used(s, feed, t, top)));
        }
        single
    };
    let sidebar_open =
        s.sidebar_hovered || s.sidebar_open || s.settings_open || s.workspace_menu_open;
    let sidebar_w = sidebar_open_width(s, feed, t, width);
    let fade = el()
        .key("sidebar-fade")
        .w(if sidebar_open {
            sidebar_w + 44.0
        } else {
            t.size.rail
        })
        .h_full()
        .absolute(0.0, 0.0)
        .linear_gradient(
            std::f32::consts::FRAC_PI_2,
            [
                (0.00, t.canvas),
                (0.76, t.canvas),
                (0.83, t.canvas.alpha(0.92)),
                (0.90, t.canvas.alpha(0.60)),
                (0.96, t.canvas.alpha(0.20)),
                (1.00, t.canvas.alpha(0.0)),
            ],
        )
        .opacity(if sidebar_open { 1.0 } else { 0.0 })
        .frame_motion(Spring::new(0.28, 0.04));
    row()
        .w_full()
        .h_full()
        .child(main)
        .child(fade)
        .child(sidebar(s, feed, t, top, sidebar_open, sidebar_w, false).absolute(0.0, 0.0))
}

fn header(s: &State, feed: &FeedState, t: &Theme, top: f32) -> El {
    let mut bar = row()
        .key("header")
        .w_full()
        .h(t.size.header)
        .mt(top)
        .px(24.0)
        .gap(8.0)
        .center_y();
    if !s.back.is_empty() {
        bar = bar.child(
            icon_button("back", &glyphs::BACK, "Back", t)
                .ml(-12.0)
                .on_press(|s: &mut State| s.go_back()),
        );
    }

    if s.route == Route::Feed {
        let label = s.active_topic.clone().unwrap_or_else(|| "Latest".into());
        bar = bar.child(
            row()
                .key("header/feed-menu")
                .h(38.0)
                .px(10.0)
                .ml(-10.0)
                .gap(6.0)
                .center_y()
                .radius(10.0)
                .fill(if s.feed_menu_open {
                    t.raised
                } else {
                    Color::TRANSPARENT
                })
                .hover_fill(t.raised)
                .role("button")
                .label(format!("Feed: {label}"))
                .focusable(true)
                .on_press(|s: &mut State| {
                    let next = !s.feed_menu_open;
                    s.close_popovers();
                    s.feed_menu_open = next;
                })
                .child(
                    text(label)
                        .font(t.ty.title)
                        .color(t.text)
                        .role("heading")
                        .truncate(),
                )
                .child(icon(&glyphs::CHEVRON, 18.0).color(t.muted)),
        );
    } else {
        bar = bar.child(
            text(title(s, feed))
                .font(t.ty.title)
                .color(t.text)
                .role("heading")
                .truncate(),
        );
    }

    // Contextual right-side header controls matching studio-app.tsx.
    bar = bar.child(el().grow(1.0));
    bar = match &s.route {
        Route::Activity => {
            let unread = s.unread_notifications(feed);
            let mut controls = row().gap(8.0).center_y().child(
                row()
                    .key("activity/filter")
                    .h(32.0)
                    .px(10.0)
                    .gap(4.0)
                    .center_y()
                    .radius(8.0)
                    .fill(t.raised)
                    .hover_fill(Theme::mix(t.text, 0.08, t.raised))
                    .role("button")
                    .label("Filter activity")
                    .focusable(true)
                    .on_press(|s: &mut State| {
                        s.activity_filter = match s.activity_filter {
                            ActivityFilter::All => ActivityFilter::Unread,
                            ActivityFilter::Unread => ActivityFilter::All,
                        };
                    })
                    .child(
                        text(match s.activity_filter {
                            ActivityFilter::All => "All",
                            ActivityFilter::Unread => "Unread",
                        })
                        .font(t.ty.small_strong)
                        .color(t.text),
                    ),
            );
            if unread > 0 {
                controls = controls.child(
                    row()
                        .key("activity/mark-all")
                        .h(32.0)
                        .px(10.0)
                        .gap(5.0)
                        .center_y()
                        .radius(8.0)
                        .border(1.0, t.line)
                        .hover_fill(t.raised)
                        .role("button")
                        .label("Mark all read")
                        .focusable(true)
                        .on_press(|s: &mut State| s.mark_notification_read(None))
                        .child(icon(&glyphs::CHECK, 14.0).color(t.text))
                        .child(text("Mark all read").font(t.ty.small_strong).color(t.text)),
                );
            }
            bar.child(controls)
        }
        Route::Spaces if feed.is_owner => bar.child(
            icon_button("spaces/new", &glyphs::PLUS, "New space", t).on_press_tx(
                |s: &mut State, tx| {
                    s.close_popovers();
                    s.modal = Some(Modal::SpaceEditor(Box::new(SpaceEditorState::new_space())));
                    tx.focus_when_shown("space-ed/name", false);
                },
            ),
        ),
        Route::Contacts if feed.is_owner => bar.child(
            icon_button("contacts/agents", &glyphs::PLUS, "Connect an agent", t).on_press(
                |s: &mut State| {
                    s.open_connect_agent();
                },
            ),
        ),
        Route::Feed => {
            if let Some(topic) = active_topic_for_feed(s, feed) {
                let topic_notifs = screens::notifications_for_topic(feed, topic);
                if !topic_notifs.is_empty() {
                    let any_enabled = topic_notifs.iter().any(|n| n.enabled);
                    bar.child(notif_header_button(
                        "topic/notif-btn",
                        38.0,
                        &glyphs::BELL,
                        if any_enabled { t.link } else { t.text },
                        s.space_notif_open,
                        topic_notifs.len(),
                        format!(
                            "Custom notifications ({} configured)",
                            topic_notifs.len()
                        ),
                        t,
                    ))
                } else {
                    bar
                }
            } else {
                bar
            }
        }
        Route::Profile(id) => {
            if let Some(actor) = feed.actor(id)
                && actor.is_space()
            {
                let level = s.space_notification_level(feed, id);
                let space_notifs = screens::notifications_for_space(feed, actor);
                let any_custom_active = space_notifs.iter().any(|n| n.enabled);
                let glyph = if level == "off" && !any_custom_active {
                    &glyphs::BELL_OFF
                } else {
                    &glyphs::BELL
                };
                let label = if space_notifs.is_empty() {
                    "Space notifications".to_owned()
                } else {
                    format!(
                        "Space notifications ({} custom)",
                        space_notifs.len()
                    )
                };
                bar.child(notif_header_button(
                    "space/notif-btn",
                    38.0,
                    glyph,
                    if level == "all" || any_custom_active {
                        t.link
                    } else {
                        t.text
                    },
                    s.space_notif_open,
                    space_notifs.len(),
                    label,
                    t,
                ))
            } else {
                bar
            }
        }
        _ => bar,
    };

    if !matches!(
        s.route,
        Route::Spaces | Route::Contacts | Route::Channel(_) | Route::Settings
    ) {
        bar = bar.child(column_add_button(
            "header/add-column",
            0,
            s.add_column_menu == Some(0),
            t,
        ));
    }
    if !s.extra_columns.is_empty() {
        bar = bar.child(column_close_button("header/close-column", 0, t));
    }

    bar
}

fn column_add_button(key: &str, col_idx: usize, open: bool, t: &Theme) -> El {
    row()
        .key(key.to_owned())
        .size(38.0, 38.0)
        .radius(8.0)
        .center()
        .fill(if open { t.raised } else { Color::TRANSPARENT })
        .hover_fill(t.raised)
        .role("button")
        .label("Open another feed")
        .focusable(true)
        .on_press(move |s: &mut State| {
            let next = if s.add_column_menu == Some(col_idx) {
                None
            } else {
                Some(col_idx)
            };
            s.close_popovers();
            s.add_column_menu = next;
        })
        .child(icon(&glyphs::PLUS, 20.0).color(t.text))
}

fn column_close_button(key: &str, col_idx: usize, t: &Theme) -> El {
    row()
        .key(key.to_owned())
        .size(34.0, 34.0)
        .radius(8.0)
        .center()
        .hover_fill(t.raised)
        .role("button")
        .label("Close feed")
        .focusable(true)
        .on_press(move |s: &mut State| s.close_column(col_idx))
        .child(icon(&glyphs::CLOSE, 18.0).color(t.muted))
}

fn extra_column_scroll_key(id: u64) -> String {
    format!("deck/extra/{id}/scroll")
}

fn extra_column(
    s: &State,
    feed: &FeedState,
    col_item: &DeckColumn,
    col_idx: usize,
    col_w: f32,
    t: &Theme,
    top: f32,
    keyboard: f32,
) -> El {
    let mut header_bar = row()
        .key(format!("deck/extra/{}/header", col_item.id))
        .w_full()
        .h(t.size.header)
        .mt(top)
        .px(24.0)
        .gap(8.0)
        .center_y();

    let col_title = match &col_item.kind {
        FeedColumn::Latest => "Latest".to_owned(),
        FeedColumn::Topic(name) => name.clone(),
        FeedColumn::Activity => "Activity".to_owned(),
        FeedColumn::Profile(id) => {
            if let Some(actor) = feed.actor(id) {
                header_bar = header_bar.child(avatar(s, actor, 26.0, t));
                actor.name.clone()
            } else {
                "Feed".to_owned()
            }
        }
    };

    header_bar = header_bar
        .child(
            text(col_title)
                .font(t.ty.title)
                .color(t.text)
                .role("heading")
                .truncate(),
        )
        .child(el().grow(1.0))
        .child(column_add_button(
            &format!("deck/extra/{}/add", col_item.id),
            col_idx,
            s.add_column_menu == Some(col_idx),
            t,
        ))
        .child(column_close_button(
            &format!("deck/extra/{}/close", col_item.id),
            col_idx,
            t,
        ));

    let scroll_key = extra_column_scroll_key(col_item.id);
    let body = col()
        .key(format!("deck/extra/{}/panel", col_item.id))
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .pb(keyboard)
        .corners([24.0, 24.0, 0.0, 0.0])
        .border_sides([1.0, 1.0, 0.0, 1.0], t.line)
        .clip_rounded(24.0)
        .fill(t.canvas)
        .child(
            col()
                .key(scroll_key.clone())
                .w_full()
                .grow(1.0)
                .min_h(0.0)
                .scroll(ScrollSpec::default())
                .child(
                    screens::column_screen(s, feed, &col_item.kind, t)
                        .key(format!("deck/extra/{}/content", col_item.id))
                        .pb(40.0),
                ),
        );

    col()
        .key(format!("deck/extra/{}", col_item.id))
        .w(col_w)
        .h_full()
        .hit()
        .wheel_scrolls(scroll_key)
        .child(header_bar)
        .child(body)
}

/// The bordered, rounded panel the screens scroll in.
fn panel(s: &State, feed: &FeedState, t: &Theme, keyboard: f32, container_w: f32, width: f32) -> El {
    let mut panel = col()
        .key(format!("panel/{:?}", s.route))
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .pb(keyboard)
        .corners([24.0, 24.0, 0.0, 0.0])
        .border_sides([1.0, 1.0, 0.0, 1.0], t.line)
        .clip_rounded(24.0)
        .fill(t.canvas);
    if let Link::Offline(why) = &s.link {
        panel = panel.child(offline_banner(why, t));
    }
    #[cfg(not(target_os = "macos"))]
    if let Some(list) = active_notif_list(s, feed, t) {
        panel = panel.child(list.border_sides([0.0, 0.0, 1.0, 0.0], t.line));
    }
    let scroll_y = s.feed_scroll_y.clone();
    let has_pending = !s.pending_new_posts.is_empty();
    let flush_handle = s.handle.clone();
    panel = panel.child(
        col()
            .key("panel/scroll")
            .w_full()
            .grow(1.0)
            .min_h(0.0)
            .scroll(ScrollSpec::default())
            .on_scroll_offset(move |pos| {
                scroll_y.store(pos.offset[1].to_bits(), std::sync::atomic::Ordering::Relaxed);
                if has_pending
                    && pos.offset[1] <= 18.0
                    && let Some(h) = &flush_handle
                {
                    h.update_if(|s, tx| s.flush_pending_new_posts(Some(tx), None));
                }
            })
            .child(screens::screen(s, feed, t, width).pb(40.0)),
    );
    if let Some(pill) = new_posts_pill(s, container_w, "panel/scroll", t) {
        panel = panel.child(pill);
    }
    panel
}

/// Floating rounded "New post(s) <avatars>" bar shown at the top of the feed when new posts
/// arrive while the reader is scrolled down.
fn new_posts_pill(
    s: &State,
    container_w: f32,
    scroll_key: &'static str,
    t: &Theme,
) -> Option<El> {
    let pending = s.pending_posts_for_current_view();
    let count = pending.len();
    if count == 0 {
        return None;
    }
    // Collect up to 3 distinct authors (newest first) for the overlapping avatar stack.
    let mut authors: Vec<&feed_model::Actor> = Vec::new();
    for p in pending.iter().rev() {
        let author = p.contributor(s.feed.as_ref());
        if !authors.iter().any(|a| a.id == author.id) {
            authors.push(author);
            if authors.len() == 3 {
                break;
            }
        }
    }
    let label = if count == 1 { "New post" } else { "New posts" };
    let avatar_count = authors.len() as f32;
    let avatars_w = if avatar_count > 0.0 {
        24.0 + (avatar_count - 1.0) * 16.0
    } else {
        0.0
    };
    let text_w = if count == 1 { 64.0 } else { 71.0 };
    let pill_w =
        (28.0 + 12.0 + 7.0 + text_w + 8.0 + avatars_w).min((container_w - 24.0).max(150.0));
    let x = ((container_w - pill_w) / 2.0).max(12.0);

    let mut avatar_stack = row().center_y();
    for (idx, author) in authors.iter().enumerate() {
        let mut ring = row()
            .size(24.0, 24.0)
            .radius(12.0)
            .center()
            .fill(t.text)
            .child(avatar(s, author, 20.0, t));
        if idx > 0 {
            ring = ring.ml(-8.0);
        }
        avatar_stack = avatar_stack.child(ring);
    }

    Some(
        row()
            .key("feed/new-posts-pill")
            .w(pill_w)
            .h(38.0)
            .px(14.0)
            .gap(7.0)
            .center()
            .absolute(x, 14.0)
            .radius(19.0)
            .fill(t.text)
            .hover_fill(Theme::mix(t.canvas, 0.10, t.text))
            .shadow(
                8.0,
                24.0,
                Color::BLACK.alpha(if t.dark { 0.45 } else { 0.20 }),
            )
            .transition(
                rune::Transition::offset(0.0, -14.0)
                    .combined(rune::Transition::scale(0.92))
                    .combined(rune::Transition::opacity()),
            )
            .transition_motion(
                Spring::new(0.36, 0.12),
                Curve::tween(0.16, Easing::EASE_IN),
            )
            .role("button")
            .label(format!("Show {count} {}", label.to_lowercase()))
            .focusable(true)
            .on_press_tx(move |s: &mut State, tx| {
                s.flush_pending_new_posts(Some(tx), Some(scroll_key));
            })
            .child(
                text("↑")
                    .font(TextStyle::new(14.0, 700.0))
                    .color(t.canvas),
            )
            .child(
                text(label)
                    .font(TextStyle::new(13.5, 600.0))
                    .color(t.canvas),
            )
            .child(avatar_stack),
    )
}

fn feed_menu_popover(
    s: &State,
    feed: &FeedState,
    t: &Theme,
    width: f32,
    top: f32,
    anchor: Option<[f32; 4]>,
) -> El {
    let mut items = col()
        .w_full()
        .max_h(320.0)
        .scroll(ScrollSpec::default())
        .gap(2.0);

    let on_latest = s.active_topic.is_none();
    items = items.child(
        row()
            .key("feed-menu/latest")
            .w_full()
            .h(40.0)
            .px(12.0)
            .gap(8.0)
            .center_y()
            .radius(10.0)
            .continuous_corners()
            .fill(if on_latest {
                t.raised
            } else {
                Color::TRANSPARENT
            })
            .hover_fill(t.raised)
            .role("button")
            .label("Latest")
            .focusable(true)
            .on_press(|s: &mut State| s.select_topic(None))
            .child(
                text("Latest")
                    .font(if on_latest {
                        t.ty.body_strong
                    } else {
                        t.ty.body
                    })
                    .color(t.text)
                    .grow(1.0),
            )
            .child(if on_latest {
                icon(&glyphs::CHECK, 16.0).color(t.link)
            } else {
                el()
            }),
    );

    if !feed.topics.is_empty() {
        items = items.child(
            text("Topics")
                .font(t.ty.tiny)
                .color(t.muted)
                .px(12.0)
                .pt(8.0)
                .pb(2.0),
        );
        for topic in &feed.topics {
            let on = s
                .active_topic
                .as_deref()
                .is_some_and(|n| n.eq_ignore_ascii_case(&topic.name) || n == topic.id);
            let name_sel = topic.name.clone();
            let topic_edit = topic.clone();
            items = items.child(
                row()
                    .key(format!("feed-menu/topic/{}", topic.id))
                    .w_full()
                    .h(40.0)
                    .px(12.0)
                    .gap(8.0)
                    .center_y()
                    .radius(10.0)
                    .continuous_corners()
                    .fill(if on { t.raised } else { Color::TRANSPARENT })
                    .hover_fill(t.raised)
                    .child(
                        row()
                            .grow(1.0)
                            .h_full()
                            .center_y()
                            .gap(6.0)
                            .role("button")
                            .label(topic.name.clone())
                            .focusable(true)
                            .on_press(move |s: &mut State| {
                                s.select_topic(Some(name_sel.clone()));
                            })
                            .child(
                                text(topic.name.clone())
                                    .font(if on { t.ty.body_strong } else { t.ty.body })
                                    .color(t.text)
                                    .truncate(),
                            )
                            .child(
                                text(
                                    topic
                                        .tags
                                        .iter()
                                        .map(|t| format!("#{t}"))
                                        .collect::<Vec<_>>()
                                        .join(" "),
                                )
                                .font(t.ty.tiny)
                                .color(t.muted)
                                .truncate()
                                .grow(1.0)
                                .shrink(),
                            ),
                    )
                    .child(
                        row()
                            .key(format!("feed-menu/edit/{}", topic.id))
                            .size(28.0, 28.0)
                            .radius(7.0)
                            .center()
                            .hover_fill(t.hover)
                            .role("button")
                            .label(format!("Edit {}", topic.name))
                            .focusable(true)
                            .on_press(move |s: &mut State| {
                                s.close_popovers();
                                s.open_topic_editor(Some(topic_edit.clone()));
                            })
                            .child(icon(&glyphs::COMPOSE, 14.0).color(t.muted)),
                    ),
            );
        }
    }

    let card = col()
        .key("feed-menu/list")
        .w(248.0)
        .padding(6.0)
        .gap(2.0)
        .radius(18.0)
        .continuous_corners()
        .fill(t.surface)
        .border(1.0, t.line)
        .shadow(
            12.0,
            32.0,
            Color::BLACK.alpha(if t.dark { 0.36 } else { 0.14 }),
        )
        .on_press(|_: &mut State| {})
        .child(items)
        .child(
            row()
                .key("feed-menu/new-topic")
                .w_full()
                .h(38.0)
                .mt(2.0)
                .px(12.0)
                .gap(8.0)
                .center_y()
                .radius(10.0)
                .continuous_corners()
                .hover_fill(t.raised)
                .role("button")
                .label("New Topic")
                .focusable(true)
                .on_press_tx(|s: &mut State, tx| {
                    s.close_popovers();
                    s.open_topic_editor(None);
                    tx.focus_when_shown("topic-ed/name", false);
                })
                .child(icon(&glyphs::PLUS, 16.0).color(t.link))
                .child(text("New Topic").font(t.ty.small_strong).color(t.link)),
        );

    let scrim = col()
        .key("feed-menu/scrim")
        .w_full()
        .h_full()
        .absolute(0.0, 0.0)
        .on_press(|s: &mut State| s.feed_menu_open = false);

    if width < t.size.wide_from {
        scrim.items_center().pt(top + 52.0).child(card)
    } else if let Some([ax, ay, _, ah]) = anchor {
        let menu_w = 248.0;
        let x = ax.clamp(
            t.size.rail + 16.0,
            (width - menu_w - 16.0).max(t.size.rail + 16.0),
        );
        scrim.pt(ay + ah + 6.0).pl(x).child(card)
    } else {
        let rail = t.size.rail;
        let recent = s.extra_columns.is_empty() && width >= t.size.recent_from;
        let column = t.size.column.min(width - rail - 48.0);
        let group = column + if recent { 24.0 + t.size.recent } else { 0.0 };
        let left = ((width - column) / 2.0)
            .min(width - 24.0 - group)
            .max(rail + 24.0);
        scrim
            .pt(top + t.size.header - 4.0)
            .pl(left + 14.0)
            .child(card)
    }
}

#[allow(clippy::too_many_arguments)]
fn add_column_popover(
    s: &State,
    feed: &FeedState,
    t: &Theme,
    width: f32,
    height: f32,
    top: f32,
    col_idx: usize,
    anchor: Option<[f32; 4]>,
) -> El {
    let menu_w = 264.0;
    let x = anchor.map_or(
        (width - menu_w - 24.0).max(t.size.rail + 16.0),
        |[ax, _, aw, _]| {
            (ax + aw - menu_w).clamp(
                t.size.rail + 16.0,
                (width - menu_w - 16.0).max(t.size.rail + 16.0),
            )
        },
    );
    let y = anchor.map_or(top + t.size.header - 4.0, |[_, ay, _, ah]| ay + ah + 6.0);
    let max_list_h = (height - y - 24.0).clamp(180.0, 460.0);

    let pick_row =
        |key: String, leading: El, label: String, subtitle: Option<String>, kind: FeedColumn| {
            let already_open = s.open_column_key(&kind).is_some();
            let mut label_col = row()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .gap(6.0)
                .center_y()
                .child(
                    text(label.clone())
                        .font(if already_open {
                            t.ty.body_strong
                        } else {
                            t.ty.body
                        })
                        .color(t.text)
                        .truncate(),
                );
            if let Some(sub) = subtitle {
                label_col = label_col.child(
                    text(sub)
                        .font(t.ty.tiny)
                        .color(t.muted)
                        .truncate()
                        .grow(1.0)
                        .shrink(),
                );
            }
            let mut r = row()
                .key(key)
                .w_full()
                .h(38.0)
                .px(10.0)
                .gap(10.0)
                .center_y()
                .radius(10.0)
                .continuous_corners()
                .fill(if already_open {
                    t.raised
                } else {
                    Color::TRANSPARENT
                })
                .hover_fill(t.raised)
                .role("button")
                .label(format!("Open {label}"))
                .focusable(true)
                .on_press_tx(move |s: &mut State, tx| {
                    let target_key = s.add_feed_column(col_idx, kind.clone());
                    tx.scroll_into_view_in("deck/scroll", target_key);
                })
                .child(leading)
                .child(label_col);
            if already_open {
                r = r.child(icon(&glyphs::CHECK, 15.0).color(t.link));
            }
            r
        };

    let section_label = |label: &str| {
        text(label.to_owned())
            .font(t.ty.tiny)
            .color(t.muted)
            .px(10.0)
            .pt(8.0)
            .pb(2.0)
    };

    let icon_box = |glyph: &'static Icon| {
        row()
            .size(22.0, 22.0)
            .center()
            .child(icon(glyph, 17.0).color(t.muted))
    };

    let mut items = col()
        .w_full()
        .max_h(max_list_h)
        .scroll(ScrollSpec::default())
        .gap(2.0)
        .child(
            text("Open another feed")
                .font(t.ty.tiny)
                .color(t.muted)
                .px(10.0)
                .pt(4.0)
                .pb(4.0),
        )
        .child(pick_row(
            "add-col/latest".into(),
            icon_box(&glyphs::HOME),
            "Latest".into(),
            None,
            FeedColumn::Latest,
        ));

    let unread = s.unread_notifications(feed);
    items = items.child(pick_row(
        "add-col/activity".into(),
        icon_box(&glyphs::BELL),
        "Activity".into(),
        (unread > 0).then(|| format!("{unread} unread")),
        FeedColumn::Activity,
    ));

    if !feed.topics.is_empty() {
        items = items.child(section_label("Topics"));
        for topic in &feed.topics {
            let tags_preview = (!topic.tags.is_empty()).then(|| {
                topic
                    .tags
                    .iter()
                    .map(|tag| format!("#{tag}"))
                    .collect::<Vec<_>>()
                    .join(" ")
            });
            let hash_badge = row()
                .size(22.0, 22.0)
                .radius(6.0)
                .center()
                .fill(t.raised)
                .child(text("#").font(t.ty.small_strong).color(t.muted));
            items = items.child(pick_row(
                format!("add-col/topic/{}", topic.id),
                hash_badge,
                topic.name.clone(),
                tags_preview,
                FeedColumn::Topic(topic.name.clone()),
            ));
        }
    }

    let spaces = feed.spaces();
    if !spaces.is_empty() {
        items = items.child(section_label("Spaces"));
        for space in spaces {
            items = items.child(pick_row(
                format!("add-col/space/{}", space.id),
                avatar(s, space, 22.0, t),
                space.name.clone(),
                None,
                FeedColumn::Profile(space.id.clone()),
            ));
        }
    }

    let mut agents: Vec<_> = feed.agents.iter().collect();
    agents.sort_by_key(|a| a.name.to_lowercase());
    if !agents.is_empty() {
        items = items.child(section_label("Agents"));
        for agent in agents {
            items = items.child(pick_row(
                format!("add-col/agent/{}", agent.id),
                avatar(s, agent, 22.0, t),
                agent.name.clone(),
                None,
                FeedColumn::Profile(agent.id.clone()),
            ));
        }
    }

    let card = col()
        .key("add-col/list")
        .w(menu_w)
        .padding(6.0)
        .gap(2.0)
        .radius(18.0)
        .continuous_corners()
        .fill(t.surface)
        .border(1.0, t.line)
        .shadow(
            12.0,
            32.0,
            Color::BLACK.alpha(if t.dark { 0.36 } else { 0.14 }),
        )
        .on_press(|_: &mut State| {})
        .child(items);

    col()
        .key("add-col/scrim")
        .w_full()
        .h_full()
        .absolute(0.0, 0.0)
        .pt(y)
        .pl(x)
        .on_press(|s: &mut State| s.add_column_menu = None)
        .child(card)
}

fn active_topic_for_feed<'a>(s: &State, feed: &'a FeedState) -> Option<&'a feed_model::Topic> {
    let topic_name = s.active_topic.as_ref()?;
    feed.topics
        .iter()
        .find(|tp| tp.name.eq_ignore_ascii_case(topic_name) || tp.id == *topic_name)
}

#[allow(clippy::too_many_arguments)]
fn notif_header_button(
    key: &'static str,
    size: f32,
    glyph: &'static Icon,
    tint: Color,
    open: bool,
    custom_count: usize,
    label: String,
    t: &Theme,
) -> El {
    let mut btn = row()
        .key(key)
        .size(size, size)
        .radius(8.0)
        .center()
        .fill(if open { t.raised } else { Color::TRANSPARENT })
        .hover_fill(t.raised)
        .role("button")
        .label(label)
        .focusable(true)
        .on_press(|s: &mut State| {
            let next = !s.space_notif_open;
            s.close_popovers();
            s.space_notif_open = next;
        })
        .child(icon(glyph, 20.0).color(tint));
    if custom_count > 0 {
        let badge_text = if custom_count > 9 {
            "9+".to_owned()
        } else {
            custom_count.to_string()
        };
        let badge_w = if badge_text.len() > 1 { 20.0 } else { 15.0 };
        let badge_x = (size - badge_w - 2.0).max(0.0);
        btn = btn.child(
            row()
                .key(format!("{key}/badge"))
                .w(badge_w)
                .h(15.0)
                .radius(7.5)
                .center()
                .fill(t.link)
                .border(1.5, t.canvas)
                .absolute(badge_x, 3.0)
                .child(
                    text(badge_text)
                        .font(TextStyle::new(9.5, 700.0))
                        .color(Color::WHITE),
                ),
        );
    }
    btn
}

#[cfg(target_os = "macos")]
fn notif_popover(list: El, t: &Theme, width: f32, height: f32, [ax, ay, aw, ah]: [f32; 4]) -> El {
    let margin = 8.0;
    let card_w = (width - 2.0 * margin).clamp(0.0, 400.0);
    let x = (ax + aw - card_w).clamp(margin, (width - card_w - margin).max(margin));
    let y = ay + ah + 6.0;
    let card = list
        .w(card_w)
        .max_h((height - y - margin).clamp(0.0, 440.0))
        .radius(16.0)
        .continuous_corners()
        .clip_rounded(16.0)
        .border(1.0, t.line)
        .shadow(
            12.0,
            32.0,
            Color::BLACK.alpha(if t.dark { 0.36 } else { 0.14 }),
        )
        .on_press(|_: &mut State| {});
    col()
        .key("notif-popover/scrim")
        .w_full()
        .h_full()
        .absolute(0.0, 0.0)
        .pt(y)
        .pl(x)
        .on_press(|s: &mut State| s.space_notif_open = false)
        .child(card)
}

fn active_notif_list(s: &State, feed: &FeedState, t: &Theme) -> Option<El> {
    if !s.space_notif_open {
        return None;
    }
    match &s.route {
        Route::Profile(id) if feed.actor(id).is_some_and(|a| a.is_space()) => {
            Some(space_notif_list(s, feed, id, t))
        }
        Route::Feed => {
            let topic = active_topic_for_feed(s, feed)?;
            let notifs = screens::notifications_for_topic(feed, topic);
            if notifs.is_empty() {
                None
            } else {
                Some(topic_notif_list(s, feed, &notifs, t))
            }
        }
        _ => None,
    }
}

fn topic_notif_list(
    s: &State,
    feed: &FeedState,
    notifs: &[&feed_model::ChannelNotificationSummary],
    t: &Theme,
) -> El {
    col()
        .key("topic-notif/list")
        .w_full()
        .max_h(360.0)
        .scroll(ScrollSpec::default())
        .px(16.0)
        .py(12.0)
        .fill(t.surface)
        .child(screens::custom_notifications_section(
            feed, notifs, s.now_ms, t, false,
        ))
}

fn space_notif_list(s: &State, feed: &FeedState, space_id: &str, t: &Theme) -> El {
    let current = s.space_notification_level(feed, space_id);
    let space_notifs = feed
        .actor(space_id)
        .map(|actor| screens::notifications_for_space(feed, actor))
        .unwrap_or_default();
    let mut menu = col()
        .key("space-notif/list")
        .w_full()
        .max_h(440.0)
        .scroll(ScrollSpec::default())
        .px(16.0)
        .py(10.0)
        .gap(2.0)
        .fill(t.surface)
        .child(
            text("Notify me about")
                .font(t.ty.tiny)
                .color(t.muted)
                .px(10.0)
                .pb(4.0),
        );
    for (level, label, desc) in [
        ("all", "All new posts", "Every post, plus tags and replies"),
        (
            "default",
            "Tags and replies",
            "Only posts that tag or reply to you",
        ),
        ("off", "Off", "Nothing from this space"),
    ] {
        let on = current == level;
        let sid = space_id.to_owned();
        menu = menu.child(
            row()
                .key(format!("space-notif/{level}"))
                .w_full()
                .px(10.0)
                .py(8.0)
                .gap(10.0)
                .center_y()
                .radius(8.0)
                .fill(if on { t.raised } else { Color::TRANSPARENT })
                .hover_fill(t.raised)
                .role("radio")
                .checked(on)
                .label(label)
                .focusable(true)
                .on_press(move |s: &mut State| {
                    s.space_notif_open = false;
                    s.set_space_notification_level(&sid, level);
                })
                .child(
                    col()
                        .grow(1.0)
                        .shrink()
                        .min_w(0.0)
                        .child(text(label).font(t.ty.small_strong).color(t.text))
                        .child(text(desc).font(t.ty.tiny).color(t.muted)),
                )
                .child(if on {
                    icon(&glyphs::CHECK, 16.0).color(t.link)
                } else {
                    el()
                }),
        );
    }
    if !space_notifs.is_empty() {
        menu = menu
            .child(el().w_full().h(1.0).my(8.0).fill(t.line))
            .child(
                col()
                    .w_full()
                    .px(6.0)
                    .pb(4.0)
                    .child(screens::custom_notifications_section(
                        feed,
                        &space_notifs,
                        s.now_ms,
                        t,
                        false,
                    )),
            );
    }
    menu
}

fn title(s: &State, feed: &FeedState) -> String {
    route_title(s, feed, &s.route)
}

fn route_title(s: &State, feed: &FeedState, route: &Route) -> String {
    match route {
        Route::Feed => s.active_topic.clone().unwrap_or_else(|| "Latest".into()),
        Route::Profile(id) => feed
            .actor(id)
            .map_or_else(|| "Profile".into(), |a| a.name.clone()),
        Route::Thread(_) => "Thread".into(),
        Route::Activity => "Activity".into(),
        Route::Spaces => "Spaces".into(),
        Route::Contacts => "Contacts".into(),
        Route::Search => "Search".into(),
        Route::Channel(id) => feed
            .channels
            .iter()
            .find(|c| c.id == *id)
            .map_or_else(|| "Channel".into(), |c| c.name.clone()),
        Route::Settings => "Settings".into(),
    }
}

/// Spaces with the latest conversations.
fn recently_used(s: &State, feed: &FeedState, t: &Theme, top: f32) -> El {
    let mut card = col()
        .key("recent")
        .w(t.size.recent)
        .ml(24.0)
        .mt(top + t.size.header)
        .px(14.0)
        .py(18.0)
        .radius(20.0)
        .border(1.0, t.line)
        .role("complementary")
        .label("Active Spaces")
        .child(
            text("Active Spaces")
                .font(rune::TextStyle {
                    size: 17.0,
                    line_height: 22.0,
                    weight: 650.0,
                    ..t.ty.body
                })
                .color(t.text)
                .mx(6.0)
                .mb(10.0),
        );
    for space in recent_spaces(feed) {
        let id = space.id.clone();
        card = card.child(
            row()
                .key(format!("recent/{}", space.id))
                .w_full()
                .min_h(56.0)
                .padding(8.0)
                .gap(12.0)
                .center_y()
                .radius(12.0)
                .hover_fill(t.raised)
                .role("button")
                .label(format!("{} Space", space.name))
                .focusable(true)
                .on_press(move |s: &mut State| s.go(Route::Profile(id.clone())))
                .child(avatar(s, space, 30.0, t))
                .child(
                    col()
                        .grow(1.0)
                        .shrink()
                        .min_w(0.0)
                        .gap(1.0)
                        .child(
                            text(space.name.clone())
                                .font(rune::TextStyle {
                                    size: 15.5,
                                    line_height: 20.0,
                                    weight: 600.0,
                                    ..t.ty.body
                                })
                                .color(t.text)
                                .truncate(),
                        )
                        .child(
                            text("Space")
                                .font(rune::TextStyle {
                                    size: 13.5,
                                    line_height: 17.0,
                                    ..t.ty.body
                                })
                                .color(t.muted),
                        ),
                )
                .child(icon(&glyphs::ARROW, 18.0).color(t.muted)),
        );
    }
    card
}

fn recent_spaces(feed: &FeedState) -> Vec<&feed_model::Actor> {
    feed.spaces().into_iter().take(8).collect()
}
/// Computes a snug open width for the hover sidebar based on the labels actually shown,
/// clamped so it never swallows more of the window than needed.
fn sidebar_open_width(s: &State, feed: &FeedState, t: &Theme, viewport_w: f32) -> f32 {
    const ICON_W: f32 = 38.0;
    const GAP_W: f32 = 6.0;
    const CHROME_W: f32 = 17.0 + ICON_W + GAP_W + 15.0;

    let multi_ws = s
        .net
        .as_ref()
        .and_then(|n| n.session.as_ref())
        .is_some_and(|sess| sess.workspaces.iter().filter(|w| w.ready).count() > 1);
    let studio_name = if feed.studio_name.is_empty() {
        s.layout.name
    } else {
        feed.studio_name.as_str()
    };
    let brand_w = (estimate_tab_label_width(studio_name, t.ty.title.size, true) - 14.0)
        + if multi_ws { 22.0 } else { 0.0 };

    let mut widest_label = brand_w;
    for label in [
        "Feed",
        "New post",
        "Search",
        "Activity",
        "Profile",
        "Spaces",
        "Contacts",
        "Settings",
    ] {
        widest_label = widest_label.max(estimate_tab_label_width(label, 15.0, true));
    }
    for actor in recent_spaces(feed)
        .into_iter()
        .chain(feed.agents.iter())
        .chain(feed.apps().into_iter())
    {
        widest_label = widest_label.max(estimate_tab_label_width(&actor.name, 15.0, true));
    }
    for ch in &feed.channels {
        let label = if ch.trigger_tag.trim().is_empty() {
            ch.name.as_str()
        } else {
            ch.trigger_tag.as_str()
        };
        widest_label = widest_label.max(estimate_tab_label_width(label, 15.0, true));
    }

    let max_w = t.size.sidebar.min((viewport_w * 0.36).max(196.0));
    (CHROME_W + widest_label + 6.0).ceil().clamp(196.0, max_w)
}

/// The sidebar: the rail, or open over the page with labels and the lists under them.
fn sidebar(
    s: &State,
    feed: &FeedState,
    t: &Theme,
    top: f32,
    open: bool,
    sidebar_w: f32,
    drawer: bool,
) -> El {
    let unread = s.unread_notifications(feed);
    let is = |r: Route| s.route == r;
    let me = feed.me.id.clone();
    let mut list = col()
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .gap(4.0)
        .scroll(ScrollSpec::default())
        .child(
            nav_row(
                s,
                t,
                open,
                sidebar_w,
                "nav/feed",
                &glyphs::HOME,
                "Feed",
                is(Route::Feed),
                0,
            )
            .on_press(|s: &mut State| {
                s.select_topic(None);
                s.go(Route::Feed);
            }),
        )
        .child(
            nav_row(
                s,
                t,
                open,
                sidebar_w,
                "nav/new",
                &glyphs::PLUS,
                "New post",
                false,
                0,
            )
            .on_press_tx(|s: &mut State, tx| {
                s.open_new_composer(None);
                tx.focus_when_shown("composer/input", false);
            }),
        )
        .child(
            nav_row(
                s,
                t,
                open,
                sidebar_w,
                "nav/search",
                &glyphs::SEARCH,
                "Search",
                is(Route::Search),
                0,
            )
            .on_press_tx(|s: &mut State, tx| {
                s.go(Route::Search);
                tx.focus_when_shown("search/input", false);
            }),
        )
        .child(
            nav_row(
                s,
                t,
                open,
                sidebar_w,
                "nav/activity",
                &glyphs::BELL,
                "Activity",
                is(Route::Activity),
                unread,
            )
            .on_press(|s: &mut State| s.go(Route::Activity)),
        )
        .child(
            nav_row(
                s,
                t,
                open,
                sidebar_w,
                "nav/profile",
                &glyphs::PROFILE,
                "Profile",
                is(Route::Profile(me.clone())),
                0,
            )
            .on_press(move |s: &mut State| s.go(Route::Profile(me.clone()))),
        )
        .child(
            nav_row(
                s,
                t,
                open,
                sidebar_w,
                "nav/spaces",
                &glyphs::SQUARE,
                "Spaces",
                is(Route::Spaces),
                0,
            )
            .on_press(|s: &mut State| s.go(Route::Spaces)),
        )
        .child(
            nav_row(
                s,
                t,
                open,
                sidebar_w,
                "nav/contacts",
                &glyphs::AT,
                "Contacts",
                is(Route::Contacts),
                0,
            )
            .on_press(|s: &mut State| s.go(Route::Contacts)),
        );
    if open {
        let spaces: Vec<&feed_model::Actor> = recent_spaces(feed);
        let agents: Vec<&feed_model::Actor> = feed.agents.iter().collect();
        let apps: Vec<&feed_model::Actor> = feed.apps();
        for (label, actors) in [("Spaces", spaces), ("Agents", agents), ("Apps", apps)] {
            let is_agents = label == "Agents";
            if actors.is_empty() && !(is_agents && feed.is_owner) {
                continue;
            }
            if is_agents && feed.is_owner {
                list = list.child(
                    row()
                        .key("nav/section/agents")
                        .mx(10.0)
                        .mt(20.0)
                        .mb(6.0)
                        .gap(4.0)
                        .center_y()
                        .child(text(label).font(t.ty.section).color(t.muted))
                        .child(
                            row()
                                .key("nav/agents/add")
                                .size(22.0, 22.0)
                                .radius(6.0)
                                .center()
                                .hover_fill(t.raised)
                                .role("button")
                                .label("Connect an agent")
                                .focusable(true)
                                .on_press(|s: &mut State| {
                                    s.open_connect_agent();
                                })
                                .child(icon(&glyphs::PLUS, 14.0).color(t.muted)),
                        ),
                );
            } else {
                list = list.child(
                    text(label)
                        .font(t.ty.section)
                        .color(t.muted)
                        .mx(10.0)
                        .mt(20.0)
                        .mb(6.0),
                );
            }
            for a in actors {
                let id = a.id.clone();
                let key = format!("nav/actor/{}", a.id);
                let on = is(Route::Profile(a.id.clone()));
                let mut lead = avatar(s, a, 24.0, t);
                if a.connected_now {
                    lead = row().size(24.0, 24.0).child(lead).child(
                        el().size(8.0, 8.0)
                            .radius(4.0)
                            .fill(rune::color::hex("#22c55e").unwrap_or(t.accent))
                            .border(1.5, t.canvas)
                            .absolute(16.5, 16.5),
                    );
                }
                list = list.child(
                    bridged_pill(s, t, open, sidebar_w, &key, &a.name, on, lead, 0)
                        .on_press(move |s: &mut State| s.go(Route::Profile(id.clone()))),
                );
            }
            // Channels section right below Agents (for owners or whenever channels exist).
            if is_agents && (!feed.channels.is_empty() || feed.is_owner) {
                let mut ch_header = row()
                    .key("nav/section/channels")
                    .mx(10.0)
                    .mt(20.0)
                    .mb(6.0)
                    .gap(4.0)
                    .center_y()
                    .child(text("Channels").font(t.ty.section).color(t.muted));
                if feed.is_owner {
                    ch_header = ch_header.child(
                        row()
                            .key("nav/channels/add")
                            .size(22.0, 22.0)
                            .radius(6.0)
                            .center()
                            .hover_fill(t.raised)
                            .role("button")
                            .label("Set up a channel")
                            .focusable(true)
                            .on_press(|s: &mut State| s.open_setup_channel())
                            .child(icon(&glyphs::PLUS, 14.0).color(t.muted)),
                    );
                }
                list = list.child(ch_header);
                for ch in &feed.channels {
                    let cid = ch.id.clone();
                    let key = format!("nav/channel/{}", ch.id);
                    let on = is(Route::Channel(ch.id.clone()));
                    let dot_color = match ch.status.as_str() {
                        "connected" => rune::color::hex("#22c55e").unwrap_or(t.success),
                        "paused" => t.muted,
                        _ => rune::color::hex("#f59e0b").unwrap_or(t.warning),
                    };
                    let lead = row()
                        .size(24.0, 24.0)
                        .center()
                        .child(crate::avatar::channel_badge(&ch.kind, 20.0))
                        .child(
                            el().size(8.0, 8.0)
                                .radius(4.0)
                                .fill(dot_color)
                                .border(1.5, t.canvas)
                                .absolute(16.0, 16.0),
                        );
                    let label = if ch.trigger_tag.trim().is_empty() {
                        ch.name.as_str()
                    } else {
                        ch.trigger_tag.as_str()
                    };
                    list = list.child(
                        bridged_pill(s, t, open, sidebar_w, &key, label, on, lead, 0)
                            .on_press(move |s: &mut State| s.go(Route::Channel(cid.clone()))),
                    );
                }
            }
        }
    }

    let mut footer = col().w_full().pt(8.0).gap(4.0);
    if let Some(action) = s.services.sidebar_action() {
        let lead = icon(action.icon, 20.0).color(t.link);
        let button = plain_nav_row(
            s,
            t,
            open,
            sidebar_w,
            &format!("nav/{}", action.id),
            action.label,
            false,
            lead,
        )
        .label(action.description)
        .on_press(action.run);
        footer = footer.child(button);
    }

    let settings_active = is(Route::Settings);
    let settings_hovered = s.hovered_nav.as_deref() == Some("nav/settings");
    let settings_color = if settings_active || settings_hovered {
        t.text
    } else {
        t.muted
    };
    let settings_btn = plain_nav_row(
        s,
        t,
        open,
        sidebar_w,
        "nav/settings",
        "Settings",
        settings_active,
        icon(&glyphs::SETTINGS, 20.0).color(settings_color),
    )
    .on_press(|s: &mut State| s.go(Route::Settings));
    footer = footer.child(settings_btn);

    let mut nav = col()
        .key("sidebar")
        .w(if open { sidebar_w } else { t.size.rail })
        .h_full()
        .pt(top)
        .pb(16.0)
        .pl(17.0)
        .pr(if open { 15.0 } else { 0.0 })
        .frame_motion(Spring::new(0.28, 0.04))
        .role("navigation")
        .label(format!("{} navigation", s.layout.name))
        .child(
            row()
                .w_full()
                .h(t.size.header)
                .center_y()
                .child(brand_item(s, feed, t, open, sidebar_w)),
        )
        .child(list)
        .child(footer);

    if drawer {
        nav = nav.fill(t.canvas);
        return nav;
    }
    nav.wheel_scrolls("panel/scroll")
        .on_hover_change(|s: &mut State, on: bool, _| {
            s.sidebar_hovered = on;
            if !on && !s.settings_open && !s.workspace_menu_open {
                s.brand_hovered = false;
                s.hovered_nav = None;
            }
        })
}

/// Studio logo + name in the sidebar's top header band, matching page title size and alignment
/// ("Latest"). Shows the full name statically whenever it fits; only fades and hover-scrolls if
/// a very long workspace name exceeds the sidebar width.
fn brand_item(s: &State, feed: &FeedState, t: &Theme, open: bool, sidebar_w: f32) -> El {
    const ICON_W: f32 = 38.0;
    const GAP_W: f32 = 6.0;
    const ITEM_H: f32 = 38.0;
    let multi_ws = s
        .net
        .as_ref()
        .and_then(|n| n.session.as_ref())
        .is_some_and(|sess| sess.workspaces.iter().filter(|w| w.ready).count() > 1);
    let name = if feed.studio_name.is_empty() {
        s.layout.name
    } else {
        feed.studio_name.as_str()
    };

    let hovered = s.brand_hovered;
    let max_label_w = (sidebar_w - 32.0 - ICON_W - GAP_W).max(48.0);
    let chevron_w = if multi_ws { 22.0 } else { 0.0 };
    let est_text_w = estimate_tab_label_width(name, t.ty.title.size, true) - 28.0;
    let max_inner_w = (max_label_w - 14.0 - chevron_w).max(24.0);
    let overflow = (est_text_w - max_inner_w).max(0.0);
    let total_w = if open {
        ICON_W + GAP_W + max_label_w
    } else {
        ICON_W
    };

    let icon_pill = row()
        .size(ICON_W, ITEM_H)
        .center()
        .child(icon(s.services.logo(), 24.0).color(t.text));

    let mut content = row().size(total_w, ITEM_H).center_y().child(icon_pill);
    if open {
        let label_inner = if overflow > 0.0 {
            let shift = if hovered { -(overflow + 8.0) } else { 0.0 };
            let scroll_motion = if hovered {
                let secs = (overflow / 26.0).clamp(2.4, 6.0);
                Curve::tween_proportional(secs, Easing::EASE_IN_OUT)
            } else {
                Curve::tween_proportional(0.65, Easing::EASE_IN_OUT)
            };
            let mut brand_clip = row()
                .key("brand/text-clip")
                .size(max_inner_w, ITEM_H)
                .center_y()
                .clip_rounded(0.0)
                .child(
                    text(name.to_owned())
                        .key("brand/text")
                        .font(t.ty.title)
                        .color(t.text)
                        .offset(shift, 0.0)
                        .offset_motion(scroll_motion),
                );
            if !hovered {
                brand_clip = brand_clip.child(
                    el().key("brand/fade")
                        .w(20.0)
                        .h(ITEM_H)
                        .absolute((max_inner_w - 18.0).max(0.0), 0.0)
                        .linear_gradient(
                            std::f32::consts::FRAC_PI_2,
                            [
                                (0.0, t.canvas.alpha(0.0)),
                                (0.85, t.canvas),
                                (1.0, t.canvas),
                            ],
                        ),
                );
            }
            brand_clip
        } else {
            row().h(ITEM_H).center_y().child(
                text(name.to_owned())
                    .key("brand/text")
                    .font(t.ty.title)
                    .color(t.text),
            )
        };

        let mut label_pill = row()
            .h(ITEM_H)
            .max_w(max_label_w)
            .ml(GAP_W)
            .pl(12.0)
            .pr(2.0)
            .gap(6.0)
            .center_y()
            .child(label_inner);
        if multi_ws {
            label_pill = label_pill.child(icon(&glyphs::CHEVRON, 16.0).color(t.muted));
        }
        content = content.child(label_pill);
    }

    row()
        .key("brand")
        .size(total_w, ITEM_H)
        .center_y()
        .role("button")
        .label(if multi_ws {
            format!("{name} · Switch Zo Cloud")
        } else {
            name.to_owned()
        })
        .focusable(true)
        .on_hover_change(|s: &mut State, entered: bool, _| {
            s.brand_hovered = entered;
        })
        .on_press(move |s: &mut State| {
            if multi_ws {
                s.workspace_menu_open = !s.workspace_menu_open;
                s.settings_open = false;
            } else {
                s.select_topic(None);
                s.go(Route::Feed);
            }
        })
        .child(content)
}

fn workspace_popover(s: &State, t: &Theme, top: f32) -> El {
    let Some(net) = &s.net else { return el() };
    let Some(sess) = &net.session else {
        return el();
    };
    let mut card = col()
        .key("workspace-menu")
        .w(228.0)
        .padding(6.0)
        .gap(2.0)
        .radius(16.0)
        .continuous_corners()
        .fill(t.surface)
        .border(1.0, t.line)
        .shadow(
            12.0,
            32.0,
            Color::BLACK.alpha(if t.dark { 0.36 } else { 0.14 }),
        )
        .on_press(|_: &mut State| {});
    for ws in sess.workspaces.iter().filter(|w| w.ready) {
        let on = net.client.id() == Some(ws.id.as_str());
        let unread = s.desktop_notify.unread(&ws.id);
        let wid = ws.id.clone();
        card = card.child(
            row()
                .key(format!("ws/{}", ws.id))
                .w_full()
                .h(38.0)
                .px(10.0)
                .gap(8.0)
                .center_y()
                .radius(10.0)
                .continuous_corners()
                .fill(if on { t.raised } else { Color::TRANSPARENT })
                .hover_fill(t.raised)
                .role("button")
                .label(ws.name.clone())
                .focusable(true)
                .on_press_tx(move |s: &mut State, tx| link::switch_workspace(s, &wid, tx))
                .child(
                    text(ws.name.clone())
                        .font(if on { t.ty.body_strong } else { t.ty.body })
                        .color(t.text)
                        .grow(1.0)
                        .truncate(),
                )
                .child(if unread > 0 { count_badge(unread, t) } else { el() })
                .child(if on {
                    icon(&glyphs::CHECK, 15.0).color(t.link)
                } else {
                    el()
                }),
        );
    }
    col()
        .key("workspace-menu/scrim")
        .w_full()
        .h_full()
        .absolute(0.0, 0.0)
        .pt(top + (t.size.header - 28.0) / 2.0 + 34.0)
        .pl(17.0)
        .on_press(|s: &mut State| s.workspace_menu_open = false)
        .child(card)
}

/// Floating Settings & Appearance popover matching the web app's `SettingsMenu`.
fn settings_popover(s: &State, t: &Theme, top: f32) -> El {
    let seg_active = if t.dark {
        Theme::mix(Color::WHITE, 0.14, t.raised)
    } else {
        t.canvas
    };
    let seg_btn = |key: &str, glyph: Option<&'static Icon>, label: &str, mode: Appearance| {
        let on = s.appearance == mode;
        let mut b = row()
            .key(key.to_owned())
            .grow(1.0)
            .h(34.0)
            .px(6.0)
            .gap(4.0)
            .radius(8.0)
            .continuous_corners()
            .center()
            .fill(if on { seg_active } else { Color::TRANSPARENT })
            .role("radio")
            .label(label.to_owned())
            .checked(on)
            .focusable(true)
            .on_press(move |s: &mut State| s.appearance = mode);
        if on {
            b = b.shadow(
                1.0,
                4.0,
                Color::BLACK.alpha(if t.dark { 0.30 } else { 0.12 }),
            );
        } else {
            b = b.hover_fill(t.text.alpha(0.06));
        }
        if let Some(g) = glyph {
            b = b.child(icon(g, 15.0).color(if on { t.text } else { t.muted }));
        }
        b.child(
            text(label.to_owned())
                .font(t.ty.tiny)
                .color(if on { t.text } else { t.muted }),
        )
    };

    let appearance = col()
        .w_full()
        .px(6.0)
        .pt(6.0)
        .pb(4.0)
        .gap(6.0)
        .child(text("Appearance").font(t.ty.tiny).color(t.muted).px(4.0))
        .child(
            row()
                .w_full()
                .padding(3.0)
                .gap(3.0)
                .radius(11.0)
                .continuous_corners()
                .fill(t.raised)
                .child(seg_btn(
                    "settings/light",
                    Some(&glyphs::SUN),
                    "Light",
                    Appearance::Light,
                ))
                .child(seg_btn(
                    "settings/dark",
                    Some(&glyphs::MOON),
                    "Dark",
                    Appearance::Dark,
                ))
                .child(seg_btn("settings/auto", None, "Auto", Appearance::System)),
        );

    let item = |key: &str, glyph: &'static Icon, label: &str, color: Color| {
        row()
            .key(key.to_owned())
            .w_full()
            .h(38.0)
            .px(10.0)
            .gap(10.0)
            .center_y()
            .radius(10.0)
            .continuous_corners()
            .hover_fill(t.raised)
            .role("button")
            .label(label.to_owned())
            .focusable(true)
            .child(icon(glyph, 16.0).color(color))
            .child(text(label.to_owned()).font(t.ty.small_strong).color(color))
    };

    let mut card = col()
        .key("settings-menu")
        .w(236.0)
        .padding(6.0)
        .gap(4.0)
        .radius(16.0)
        .continuous_corners()
        .fill(t.surface)
        .border(1.0, t.line)
        .shadow(
            12.0,
            32.0,
            Color::BLACK.alpha(if t.dark { 0.36 } else { 0.14 }),
        )
        .on_press(|_: &mut State| {})
        .child(appearance);
    let downloads = s.services.downloads().filter(|_| cfg!(target_arch = "wasm32"));
    if downloads.is_some() || s.net.is_some() {
        card = card.child(el().w_full().h(1.0).my(2.0).fill(t.line));
    }
    if let Some(render) = downloads {
        card = card.child(
            item("settings/native-app", &glyphs::DOWNLOAD, "Native app", t.text).on_press(
                move |s: &mut State| {
                    s.settings_open = false;
                    s.modal = Some(Modal::Client(render));
                },
            ),
        );
    }

    if let Some(net) = &s.net {
        card = card.child(
            item("settings/refresh", &glyphs::REFRESH, "Refresh", t.text).on_press(
                |s: &mut State| {
                    s.settings_open = false;
                    link::reset_digest(s);
                    link::read_feed(s);
                    s.show_notice("Refreshing…");
                },
            ),
        );
        if let Some(docs_url) = s.services.docs_url(&net.server.origin) {
            card = card.child(
                item("settings/docs", &glyphs::EXTERNAL, "Docs", t.text).on_press_tx(
                    move |s: &mut State, tx| {
                        s.settings_open = false;
                        tx.open_url(&docs_url).ok();
                    },
                ),
            );
        }
        card = card.child(
            item("settings/sign-out", &glyphs::LOGOUT, "Sign out", t.text).on_press(link::sign_out),
        );
    }

    let _ = top;
    col()
        .key("settings-menu/scrim")
        .w_full()
        .h_full()
        .absolute(0.0, 0.0)
        .pb(52.0)
        .pl(17.0)
        .on_press(|s: &mut State| s.settings_open = false)
        .child(el().grow(1.0))
        .child(card)
}

/// One continuous contour matching Draft's tabs: `36pt` height, `9pt` outer corners,
/// and `6pt` cubic-Bezier scooped necks between lobes.
fn draft_pill_path(widths: &[f32]) -> (f32, Path) {
    let (r, h, g, k) = (9.0_f32, 36.0_f32, 6.0_f32, 0.5522848_f32);
    let width = widths.iter().sum::<f32>() + g * widths.len().saturating_sub(1) as f32;
    let mut p = Path::new().move_to([r, 0.0]);
    let mut x = 0.0;
    let mut joins = Vec::new();
    for w in widths.iter().take(widths.len().saturating_sub(1)) {
        let a = x + w;
        let b = a + g;
        let q = g / 2.0;
        joins.push((a, b));
        p = p
            .line_to([a - r, 0.0])
            .cubic_to([a - r + r * k, 0.0], [a, r - r * k], [a, r])
            .cubic_to([a, r + q * k], [a + q - q * k, r + q], [a + q, r + q])
            .cubic_to([b - q + q * k, r + q], [b, r + q * k], [b, r])
            .cubic_to([b, r - r * k], [b + r - r * k, 0.0], [b + r, 0.0]);
        x = b;
    }
    p = p
        .line_to([width - r, 0.0])
        .cubic_to([width - r + r * k, 0.0], [width, r - r * k], [width, r])
        .line_to([width, h - r])
        .cubic_to(
            [width, h - r + r * k],
            [width - r + r * k, h],
            [width - r, h],
        );
    for (a, b) in joins.into_iter().rev() {
        let q = g / 2.0;
        p = p
            .line_to([b + r, h])
            .cubic_to([b + r - r * k, h], [b, h - r + r * k], [b, h - r])
            .cubic_to(
                [b, h - r - q * k],
                [b - q + q * k, h - r - q],
                [b - q, h - r - q],
            )
            .cubic_to([a + q - q * k, h - r - q], [a, h - r - q * k], [a, h - r])
            .cubic_to([a, h - r + r * k], [a - r + r * k, h], [a - r, h]);
    }
    p = p
        .line_to([r, h])
        .cubic_to([r - r * k, h], [0.0, h - r + r * k], [0.0, h - r])
        .line_to([0.0, r])
        .cubic_to([0.0, r - r * k], [r - r * k, 0.0], [r, 0.0])
        .close();
    (width, p)
}

fn estimate_tab_label_width(label: &str, font_size: f32, bold: bool) -> f32 {
    let mut units = 0.0_f32;
    for ch in label.chars() {
        units += match ch {
            'i' | 'l' | 'I' | 'j' | '!' | '.' | ',' | ':' | ';' | '\'' | '|' => 0.36,
            'f' | 'r' | 't' | '(' | ')' | '[' | ']' | '-' => 0.46,
            ' ' => 0.34,
            'm' | 'w' | 'M' | 'W' | 'G' | 'O' | 'Q' | 'D' | 'H' | 'N' | 'U' => 0.92,
            c if c.is_ascii_uppercase() => 0.78,
            _ => 0.66,
        };
    }
    let weight_factor = if bold { 1.06 } else { 1.0 };
    units * font_size * weight_factor + 28.0
}

/// Pinched-bridge combined icon + label pill in Draft's `28pt` tab shape:
/// one continuous `7pt`-cornered contour with a `5.25pt` cubic-Bezier scooped waist,
/// flat solid fill drawn directly on the row so children never unmount/remount or flicker on hover.
#[allow(clippy::too_many_arguments)]
fn bridged_pill(
    s: &State,
    t: &Theme,
    open: bool,
    sidebar_w: f32,
    key: &str,
    label: &str,
    on: bool,
    leading: El,
    badge: usize,
) -> El {
    const ICON_W: f32 = 38.0;
    const GAP_W: f32 = 6.0;
    const PILL_H: f32 = 36.0;
    let hovered = s.hovered_nav.as_deref() == Some(key);
    let lit = on || hovered;
    let max_label_w = (sidebar_w - 32.0 - ICON_W - GAP_W).max(56.0);
    let label_w = estimate_tab_label_width(label, 15.0, on).clamp(52.0, max_label_w);
    let total_w = if open {
        ICON_W + GAP_W + label_w
    } else {
        ICON_W
    };

    let mut icon_pill = row()
        .key("icon")
        .size(ICON_W, PILL_H)
        .center()
        .child(leading);
    if badge > 0 {
        icon_pill = icon_pill.child(count_badge(badge, t).absolute(20.0, -2.0));
    }

    let mut content = row()
        .key("content")
        .size(total_w, PILL_H)
        .center_y()
        .child(icon_pill);
    if open {
        let label_pill = row()
            .key("label")
            .size(label_w, PILL_H)
            .ml(GAP_W)
            .px(12.0)
            .center_y()
            .child(
                text(label.to_owned())
                    .key("text")
                    .font(TextStyle::new(15.0, if on { 600.0 } else { 500.0 }))
                    .color(t.text)
                    .truncate(),
            );
        content = content.child(label_pill);
    }

    let hover_key = key.to_owned();
    let mut r = row()
        .key(key.to_owned())
        .size(total_w, PILL_H)
        .center_y()
        .role("button")
        .label(label.to_owned())
        .checked(on)
        .focusable(true)
        .on_hover_change(move |s: &mut State, entered: bool, _| {
            if entered {
                s.hovered_nav = Some(hover_key.clone());
            } else if s.hovered_nav.as_deref() == Some(hover_key.as_str()) {
                s.hovered_nav = None;
            }
        });

    if lit {
        let widths: &[f32] = if open { &[ICON_W, label_w] } else { &[ICON_W] };
        let (_, outline) = draft_pill_path(widths);
        r = r.shape(Shape::new().fill_path(&outline, t.raised));
    }

    r.child(content)
}

/// One place to go: a 20-point glyph in a 38 × 36 lobe, bridged to its label lobe when open.
#[allow(clippy::too_many_arguments)]
fn nav_row(
    s: &State,
    t: &Theme,
    open: bool,
    sidebar_w: f32,
    key: &str,
    glyph: &'static Icon,
    label: &str,
    on: bool,
    badge: usize,
) -> El {
    let leading = icon(if on { solid(glyph) } else { glyph }, 20.0).color(t.text);
    bridged_pill(s, t, open, sidebar_w, key, label, on, leading, badge)
}

/// Transparent footer navigation row aligned with the sidebar rail, with no pill background.
#[allow(clippy::too_many_arguments)]
fn plain_nav_row(
    s: &State,
    t: &Theme,
    open: bool,
    sidebar_w: f32,
    key: &str,
    label: &str,
    on: bool,
    leading: El,
) -> El {
    const ICON_W: f32 = 38.0;
    const GAP_W: f32 = 6.0;
    const PILL_H: f32 = 36.0;
    let hovered = s.hovered_nav.as_deref() == Some(key);
    let max_label_w = (sidebar_w - 32.0 - ICON_W - GAP_W).max(56.0);
    let label_w = estimate_tab_label_width(label, 15.0, on).clamp(52.0, max_label_w);
    let total_w = if open {
        ICON_W + GAP_W + label_w
    } else {
        ICON_W
    };
    let text_color = if on || hovered { t.text } else { t.muted };

    let icon_cell = row()
        .key("icon")
        .size(ICON_W, PILL_H)
        .center()
        .child(leading);
    let mut content = row()
        .key("content")
        .size(total_w, PILL_H)
        .center_y()
        .child(icon_cell);
    if open {
        let label_cell = row()
            .key("label")
            .size(label_w, PILL_H)
            .ml(GAP_W)
            .px(12.0)
            .center_y()
            .child(
                text(label.to_owned())
                    .key("text")
                    .font(TextStyle::new(15.0, if on { 600.0 } else { 500.0 }))
                    .color(text_color)
                    .truncate(),
            );
        content = content.child(label_cell);
    }

    let hover_key = key.to_owned();
    row()
        .key(key.to_owned())
        .size(total_w, PILL_H)
        .center_y()
        .role("button")
        .label(label.to_owned())
        .checked(on)
        .focusable(true)
        .on_hover_change(move |s: &mut State, entered: bool, _| {
            if entered {
                s.hovered_nav = Some(hover_key.clone());
            } else if s.hovered_nav.as_deref() == Some(hover_key.as_str()) {
                s.hovered_nav = None;
            }
        })
        .child(content)
}

/// The web's `.navBadge`: a red pill with a white count, ringed in the page colour.
pub fn count_badge(n: usize, t: &Theme) -> El {
    row()
        .key("badge")
        .h(20.0)
        .min_w(20.0)
        .px(5.0)
        .radius(10.0)
        .center()
        .fill(t.badge)
        .border(1.5, t.canvas)
        .transition(rune::Transition::scale(0.55).combined(rune::Transition::opacity()))
        .transition_motion(
            Spring::new(0.32, 0.22),
            Curve::tween(0.14, Easing::EASE_IN),
        )
        .child(
            text(if n > 99 {
                "99+".to_owned()
            } else {
                n.to_string()
            })
            .font(t.ty.badge)
            .color(Color::WHITE),
        )
}

/// One phone page: its header and scrolling content. A back swipe draws the page being returned
/// to (`under`) beneath the current one.
#[allow(clippy::too_many_arguments)]
fn phone_page(
    s: &State,
    feed: &FeedState,
    t: &Theme,
    route: &Route,
    can_go_back: bool,
    under: bool,
    width: f32,
    top: f32,
    bottom: f32,
    keyboard: f32,
) -> El {
    let leading = if !can_go_back {
        icon_button("menu", &glyphs::MENU, "Menu", t).on_press(|s: &mut State| {
            s.close_popovers();
            s.sidebar_open = !s.sidebar_open;
        })
    } else {
        icon_button("back", &glyphs::BACK, "Back", t).on_press(|s: &mut State| s.go_back())
    };
    let me = feed.me.id.clone();
    let center_title = if *route == Route::Feed {
        row()
            .key("phone/feed-menu")
            .h(36.0)
            .px(10.0)
            .gap(4.0)
            .center_y()
            .radius(10.0)
            .hover_fill(t.raised)
            .role("button")
            .label("Choose feed")
            .focusable(true)
            .on_press(|s: &mut State| {
                let next = !s.feed_menu_open;
                s.close_popovers();
                s.feed_menu_open = next;
            })
            .child(
                text(route_title(s, feed, route))
                    .font(rune::TextStyle {
                        size: 19.0,
                        ..t.ty.title
                    })
                    .color(t.text)
                    .role("heading")
                    .truncate(),
            )
            .child(icon(&glyphs::CHEVRON, 16.0).color(t.muted))
    } else {
        text(route_title(s, feed, route))
            .font(rune::TextStyle {
                size: 19.0,
                ..t.ty.title
            })
            .color(t.text)
            .role("heading")
            .truncate()
    };

    let trailing = match route {
        Route::Profile(id) if feed.actor(id).is_some_and(|a| a.is_space()) => {
            let level = s.space_notification_level(feed, id);
            let space_notifs = feed
                .actor(id)
                .map(|actor| screens::notifications_for_space(feed, actor))
                .unwrap_or_default();
            let any_custom_active = space_notifs.iter().any(|n| n.enabled);
            let glyph = if level == "off" && !any_custom_active {
                &glyphs::BELL_OFF
            } else {
                &glyphs::BELL
            };
            let label = if space_notifs.is_empty() {
                "Space notifications".to_owned()
            } else {
                format!("Space notifications ({} custom)", space_notifs.len())
            };
            notif_header_button(
                "space/notif-btn",
                44.0,
                glyph,
                if level == "all" || any_custom_active {
                    t.link
                } else {
                    t.text
                },
                s.space_notif_open,
                space_notifs.len(),
                label,
                t,
            )
        }
        Route::Feed
            if active_topic_for_feed(s, feed)
                .is_some_and(|tp| !screens::notifications_for_topic(feed, tp).is_empty()) =>
        {
            let topic = active_topic_for_feed(s, feed);
            let notifs = topic
                .map(|tp| screens::notifications_for_topic(feed, tp))
                .unwrap_or_default();
            let any_enabled = notifs.iter().any(|n| n.enabled);
            notif_header_button(
                "topic/notif-btn",
                44.0,
                &glyphs::BELL,
                if any_enabled { t.link } else { t.text },
                s.space_notif_open,
                notifs.len(),
                format!("Custom notifications ({} configured)", notifs.len()),
                t,
            )
        }
        Route::Spaces if feed.is_owner => {
            icon_button("phone/new-space", &glyphs::PLUS, "New space", t).on_press_tx(
                |s: &mut State, tx| {
                    s.close_popovers();
                    s.modal = Some(Modal::SpaceEditor(Box::new(SpaceEditorState::new_space())));
                    tx.focus_when_shown("space-ed/name", false);
                },
            )
        }
        Route::Activity if s.unread_notifications(feed) > 0 => {
            icon_button("phone/mark-all", &glyphs::CHECK, "Mark all read", t)
                .on_press(|s: &mut State| s.mark_notification_read(None))
        }
        _ => row()
            .key("me")
            .size(44.0, 44.0)
            .center()
            .role("button")
            .label("Profile")
            .focusable(true)
            .on_press(move |s: &mut State| s.go(Route::Profile(me.clone())))
            .child(avatar(s, &feed.me, 28.0, t)),
    };

    let bar = row()
        .key("header")
        .w_full()
        .h(60.0)
        .mt(top)
        .px(16.0)
        .center_y()
        .child(leading)
        .child(
            row()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .center()
                .child(center_title),
        )
        .child(trailing);

    let kb_open = keyboard > 0.0;
    let bar_bottom = phone_bar_bottom(bottom);
    let scroll_pad_bottom = if kb_open { 24.0 } else { bar_bottom + 84.0 };

    let mut body = col()
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .pb(if kb_open { keyboard } else { 0.0 });
    if let Link::Offline(why) = &s.link {
        body = body.child(offline_banner(why, t));
    }
    #[cfg(not(target_os = "macos"))]
    if let Some(list) = active_notif_list(s, feed, t) {
        body = body.child(list.border_sides([0.0, 0.0, 1.0, 0.0], t.line));
    }
    let scroll_y = s.feed_scroll_y.clone();
    let has_pending = !s.pending_new_posts.is_empty();
    let flush_handle = s.handle.clone();
    body = body.child(
        col()
            .key(format!("page/{route:?}"))
            .w_full()
            .grow(1.0)
            .min_h(0.0)
            .child(
                col()
                    .key("page/scroll")
                    .w_full()
                    .grow(1.0)
                    .min_h(0.0)
                    .scroll(ScrollSpec::default())
                    .on_scroll_offset(move |pos| {
                        if under {
                            return;
                        }
                        scroll_y
                            .store(pos.offset[1].to_bits(), std::sync::atomic::Ordering::Relaxed);
                        if has_pending
                            && pos.offset[1] <= 18.0
                            && let Some(h) = &flush_handle
                        {
                            h.update_if(|s, tx| s.flush_pending_new_posts(Some(tx), None));
                        }
                    })
                    .child(screens::screen_at(s, feed, t, width, route).pb(scroll_pad_bottom)),
            ),
    );
    if let Some(pill) = new_posts_pill(s, width, "page/scroll", t) {
        body = body.child(pill);
    }

    col()
        .key("phone/page")
        .w_full()
        .h_full()
        .fill(t.canvas)
        .child(bar)
        .child(body)
}

fn phone_bar_bottom(bottom: f32) -> f32 {
    (bottom - 14.0).max(14.0)
}

/// The phone layout: grouped-card push sidebar underneath, main page gliding right on a spring,
/// and a floating frosted-glass capsule tab bar hovering over the live scrolling feed.
fn phone(
    s: &State,
    feed: &FeedState,
    t: &Theme,
    width: f32,
    height: f32,
    top: f32,
    bottom: f32,
    keyboard: f32,
) -> El {
    let drawer_w = (width - 88.0).clamp(250.0, 296.0);
    let overlay_w = width;
    let slide_spring = Spring::new(0.30, 0.06);
    let open_threshold = (drawer_w * 0.25).min(72.0);
    let close_threshold = (drawer_w * 0.22).min(64.0);

    // Pages stack by how far back they reach, so a back swipe uncovers the page below and the
    // tabs share one layer.
    let back_to = s.phone_back_route();
    let depth = s.phone_depth();
    let drag = s.page_drag.filter(|_| back_to.is_some());
    let layer = |depth: usize, page: El| {
        row()
            .key(format!("phone/layer/{depth}"))
            .size(width, height)
            .absolute(0.0, 0.0)
            .child(page)
    };
    let mut page = layer(
        depth,
        phone_page(
            s,
            feed,
            t,
            &s.route,
            back_to.is_some(),
            false,
            width,
            top,
            bottom,
            keyboard,
        ),
    );
    let mut under = None;
    if let (Some(dx), Some(route)) = (drag, &back_to) {
        page = page
            .offset(dx, 0.0)
            .shadow(0.0, 24.0, Color::BLACK.alpha(0.18))
            .transition(Transition::offset(width, 0.0).fade_last(0.01));
        let below = s.phone_page_can_go_back(route);
        under = Some(
            layer(
                depth - 1,
                phone_page(
                    s, feed, t, route, below, true, width, top, bottom, keyboard,
                ),
            )
            .offset((dx - width) * 0.3, 0.0)
            .inert()
            .a11y_hidden(),
        );
    } else {
        page = page.offset_motion(slide_spring);
    }

    let drawer_visible = s.sidebar_open || s.sidebar_drag.is_some();
    let drawer_x = s
        .sidebar_drag
        .unwrap_or(if s.sidebar_open { 0.0 } else { -overlay_w });
    let mut drawer_el = phone_sidebar(s, feed, t, drawer_w, overlay_w, top, bottom)
        .offset(drawer_x, 0.0);
    if s.sidebar_drag.is_none() {
        drawer_el = drawer_el.offset_motion(slide_spring);
    }
    if s.sidebar_open {
        drawer_el = drawer_el
            .claims_drag_axis(true)
            .on_drag(move |s: &mut State, d: &mut Drag, tx: &mut Tx| match d.phase {
                Phase::Down => {
                    s.sidebar_drag = Some(0.0);
                }
                Phase::Move => {
                    s.sidebar_drag = Some(d.dx.clamp(-overlay_w, 0.0));
                }
                Phase::Up => {
                    s.sidebar_drag = None;
                    if !d.cancelled() && d.dx <= -close_threshold {
                        s.sidebar_open = false;
                        s.settings_open = false;
                        s.workspace_menu_open = false;
                        tx.haptic(Haptic::Selection);
                    }
                }
            });
    }
    if !drawer_visible {
        drawer_el = drawer_el.inert().a11y_hidden();
    }

    let mut root = row()
        .key("phone/root")
        .w_full()
        .h_full()
        .fill(t.canvas);
    if let Some(under) = under {
        root = root.child(under);
    }
    root = root.child(page);
    if keyboard <= 0.0 {
        root = root.child(floating_tab_bar(
            s,
            feed,
            t,
            height,
            phone_bar_bottom(bottom),
        )
        // Stays above a page that is sliding away.
        .paint_order(1));
    }

    // A swipe in from the left edge goes back on any page you can leave. Only the main pages
    // (the tab bar's) open the menu with it, and nothing moves under an open sheet.
    let sheet_open = s.modal.is_some();
    if back_to.is_some() && !sheet_open {
        let back_threshold = (width * 0.28).min(110.0);
        root = root.on_edge_drag(
            SwipeEdge::Left,
            28.0,
            move |s: &mut State, d: &mut Drag, tx: &mut Tx| match d.phase {
                Phase::Down => {
                    s.close_popovers();
                    s.page_drag = Some(0.0);
                }
                Phase::Move => {
                    s.page_drag = Some(d.dx.clamp(0.0, width));
                }
                Phase::Up => {
                    s.page_drag = None;
                    if !d.cancelled() && d.dx >= back_threshold {
                        s.go_back();
                        tx.haptic(Haptic::Selection);
                    }
                }
            },
        );
    } else if back_to.is_none() && !sheet_open && !s.sidebar_open {
        root = root.on_edge_drag(
            SwipeEdge::Left,
            28.0,
            move |s: &mut State, d: &mut Drag, tx: &mut Tx| match d.phase {
                Phase::Down => {
                    s.close_popovers();
                    s.sidebar_drag = Some(-drawer_w);
                }
                Phase::Move => {
                    s.sidebar_drag = Some((-drawer_w + d.dx.max(0.0)).min(0.0));
                }
                Phase::Up => {
                    s.sidebar_drag = None;
                    if !d.cancelled() && d.dx >= open_threshold {
                        s.sidebar_open = true;
                        tx.haptic(Haptic::Selection);
                    }
                }
            },
        );
    }

    if s.sidebar_open {
        root = root.child(
            el().key("phone/dismiss")
                .paint_order(2)
                .w_full()
                .h_full()
                .absolute(0.0, 0.0)
                .role("button")
                .label("Close menu")
                .on_press(|s: &mut State| {
                    s.sidebar_open = false;
                    s.sidebar_drag = None;
                    s.settings_open = false;
                    s.workspace_menu_open = false;
                })
                .claims_drag_axis(true)
                .on_drag(move |s: &mut State, d: &mut Drag, tx: &mut Tx| match d.phase {
                    Phase::Down => {
                        s.sidebar_drag = Some(0.0);
                    }
                    Phase::Move => {
                        s.sidebar_drag = Some(d.dx.clamp(-overlay_w, 0.0));
                    }
                    Phase::Up => {
                        s.sidebar_drag = None;
                        if !d.cancelled() && d.dx <= -close_threshold {
                            s.sidebar_open = false;
                            s.settings_open = false;
                            s.workspace_menu_open = false;
                            tx.haptic(Haptic::Selection);
                        }
                    }
                }),
        );
    }

    root.child(drawer_el.paint_order(3))
}

/// Translucent iOS overlay sidebar that slides on top of the page with a softly feathered
/// right edge so the feed remains faintly visible behind it.
fn phone_sidebar(
    s: &State,
    feed: &FeedState,
    t: &Theme,
    drawer_w: f32,
    overlay_w: f32,
    top: f32,
    bottom: f32,
) -> El {
    let grouped_bg = t.canvas;
    let card_hover = if t.dark {
        Color::WHITE.alpha(0.07)
    } else {
        Color::BLACK.alpha(0.05)
    };
    let unread = s.unread_notifications(feed);
    let me = feed.me.id.clone();

    let sidebar_focus = s.sidebar_open;
    let section_group = |rows: Vec<El>| {
        let mut group = col().w_full().gap(2.0);
        for item in rows {
            group = group.child(item.radius(12.0).continuous_corners());
        }
        group
    };
    let section_title = |title: &str| {
        text(title.to_owned())
            .font(t.ty.section)
            .color(t.muted)
            .px(14.0)
            .pt(16.0)
            .pb(4.0)
    };

    let row_font = rune::TextStyle {
        size: 16.0,
        line_height: 20.0,
        weight: 600.0,
        ..t.ty.body
    };

    // Header: bold workspace name (workspace switcher if multiple) + compose button.
    let workspaces: Vec<&feed_client::Workspace> = s
        .net
        .as_ref()
        .and_then(|n| n.session.as_ref())
        .map(|sess| sess.workspaces.iter().filter(|w| w.ready).collect())
        .unwrap_or_default();
    let ws_name = if feed.studio_name.is_empty() {
        s.layout.name.to_owned()
    } else {
        feed.studio_name.clone()
    };
    let mut header_left = row()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .gap(6.0)
        .center_y()
        .child(
            text(ws_name)
                .font(rune::TextStyle {
                    size: 18.0,
                    line_height: 22.0,
                    weight: 700.0,
                    ..t.ty.title
                })
                .color(t.text)
                .truncate(),
        );
    if workspaces.len() > 1 {
        header_left = header_left
            .role("button")
            .label("Switch Zo Cloud")
            .focusable(sidebar_focus)
            .on_press(|s: &mut State| s.workspace_menu_open = !s.workspace_menu_open)
            .child(icon(&glyphs::CHEVRON, 16.0).color(t.muted));
    }
    let header = row()
        .w_full()
        .px(14.0)
        .pb(4.0)
        .center_y()
        .child(header_left);

    let mut content = col()
        .w_full()
        .px(8.0)
        .pt(top + 16.0)
        .pb(bottom + 28.0)
        .gap(4.0)
        .child(header);

    if s.workspace_menu_open && workspaces.len() > 1 {
        let current = s.net.as_ref().and_then(|n| n.client.id());
        let mut ws_rows = Vec::new();
        for ws in workspaces {
            let active = current == Some(ws.id.as_str());
            let unread = s.desktop_notify.unread(&ws.id);
            let id = ws.id.clone();
            ws_rows.push(
                row()
                    .key(format!("phone-nav/ws/{}", ws.id))
                    .w_full()
                    .h(48.0)
                    .px(18.0)
                    .center_y()
                    .hover_fill(card_hover)
                    .role("button")
                    .label(ws.name.clone())
                    .focusable(sidebar_focus)
                    .on_press_tx(move |s: &mut State, tx| {
                        s.workspace_menu_open = false;
                        s.sidebar_open = false;
                        link::switch_workspace(s, &id, tx);
                    })
                    .child(
                        text(ws.name.clone())
                            .font(row_font)
                            .color(t.text)
                            .grow(1.0)
                            .truncate(),
                    )
                    .child(if unread > 0 { count_badge(unread, t) } else { el() })
                    .child(if active {
                        icon(&glyphs::CHECK, 18.0).color(t.text)
                    } else {
                        el()
                    }),
            );
        }
        content = content.child(section_group(ws_rows));
    }

    let icon_slot = |glyph: &'static Icon, size: f32, color: Color| {
        row()
            .size(26.0, 26.0)
            .center()
            .child(icon(glyph, size).color(color))
    };

    // Section 1: Primary navigation with left-aligned icons and badge on the Activity bell.
    let dir_row = |key: &str, label: &str, glyph: &'static Icon, badge: usize| {
        let mut mark = icon_slot(glyph, 20.0, t.text);
        if badge > 0 {
            mark = mark.child(count_badge(badge, t).absolute(12.0, -5.0));
        }
        row()
            .key(key.to_owned())
            .w_full()
            .h(48.0)
            .px(14.0)
            .gap(12.0)
            .center_y()
            .hover_fill(card_hover)
            .role("button")
            .label(label.to_owned())
            .focusable(sidebar_focus)
            .child(mark)
            .child(
                text(label.to_owned())
                    .font(row_font)
                    .color(t.text)
                    .grow(1.0),
            )
    };
    let feed_glyph = if s.route == Route::Feed {
        &glyphs::HOME_FILLED
    } else {
        &glyphs::HOME
    };
    content = content.child(col().w_full().pt(6.0).child(section_group(vec![
            dir_row("phone-nav/feed", "Feed", feed_glyph, 0).on_press(|s: &mut State| {
                s.select_topic(None);
                s.go(Route::Feed);
            }),
            dir_row("phone-nav/spaces", "Spaces", &glyphs::SQUARE, 0)
                .on_press(|s: &mut State| s.go(Route::Spaces)),
            dir_row("phone-nav/contacts", "Contacts", &glyphs::AT, 0)
                .on_press(|s: &mut State| s.go(Route::Contacts)),
            dir_row("phone-nav/profile", "Profile", &glyphs::PROFILE, 0)
                .on_press(move |s: &mut State| s.go(Route::Profile(me.clone()))),
            dir_row("phone-nav/activity", "Activity", &glyphs::BELL, unread)
                .on_press(|s: &mut State| s.go(Route::Activity)),
        ])));

    // Section 2: Spaces (all spaces).
    let spaces = recent_spaces(feed);
    if !spaces.is_empty() {
        let space_rows: Vec<El> = spaces
            .into_iter()
            .map(|space| {
                let id = space.id.clone();
                let on = s.route == Route::Profile(id.clone());
                row()
                    .key(format!("phone-nav/space/{id}"))
                    .w_full()
                    .h(46.0)
                    .px(14.0)
                    .gap(12.0)
                    .center_y()
                    .hover_fill(card_hover)
                    .role("button")
                    .label(space.name.clone())
                    .focusable(sidebar_focus)
                    .on_press(move |s: &mut State| s.go(Route::Profile(id.clone())))
                    .child(avatar(s, space, 26.0, t))
                    .child(
                        text(space.name.clone())
                            .font(row_font)
                            .color(t.text)
                            .grow(1.0)
                            .truncate(),
                    )
                    .child(if on {
                        icon(&glyphs::CHECK, 17.0).color(t.link)
                    } else {
                        el()
                    })
            })
            .collect();
        content = content
            .child(section_title("Spaces"))
            .child(section_group(space_rows));
    }

    // Section 3: Agents (all agents, with + button right after title for owners).
    let agents: Vec<&feed_model::Actor> = feed.agents.iter().collect();
    if !agents.is_empty() || feed.is_owner {
        let agents_header = if feed.is_owner {
            row()
                .key("phone-nav/section/agents")
                .px(14.0)
                .pt(16.0)
                .pb(4.0)
                .gap(4.0)
                .center_y()
                .child(text("Agents").font(t.ty.section).color(t.muted))
                .child(
                    row()
                        .key("phone-nav/agents/add")
                        .size(22.0, 22.0)
                        .radius(6.0)
                        .center()
                        .hover_fill(card_hover)
                        .role("button")
                        .label("Connect an agent")
                        .focusable(sidebar_focus)
                        .on_press(|s: &mut State| {
                            s.sidebar_open = false;
                            s.open_connect_agent();
                        })
                        .child(icon(&glyphs::PLUS, 14.0).color(t.muted)),
                )
        } else {
            section_title("Agents")
        };
        let agent_rows: Vec<El> = agents
            .into_iter()
            .map(|actor| {
                let id = actor.id.clone();
                let mut lead = avatar(s, actor, 26.0, t);
                if actor.connected_now {
                    lead = row().size(26.0, 26.0).child(lead).child(
                        el().size(8.0, 8.0)
                            .radius(4.0)
                            .fill(rune::color::hex("#22c55e").unwrap_or(t.accent))
                            .border(1.5, grouped_bg)
                            .absolute(18.0, 18.0),
                    );
                }
                row()
                    .key(format!("phone-nav/actor/{id}"))
                    .w_full()
                    .h(46.0)
                    .px(14.0)
                    .gap(12.0)
                    .center_y()
                    .hover_fill(card_hover)
                    .role("button")
                    .label(actor.name.clone())
                    .focusable(sidebar_focus)
                    .on_press(move |s: &mut State| s.go(Route::Profile(id.clone())))
                    .child(lead)
                    .child(
                        text(actor.name.clone())
                            .font(row_font)
                            .color(t.text)
                            .grow(1.0)
                            .truncate(),
                    )
            })
            .collect();
        content = content
            .child(agents_header)
            .child(section_group(agent_rows));
    }

    // Section 3b: Channels right below Agents.
    if !feed.channels.is_empty() || feed.is_owner {
        let mut channels_header = row()
            .key("phone-nav/section/channels")
            .px(14.0)
            .pt(16.0)
            .pb(4.0)
            .gap(4.0)
            .center_y()
            .child(text("Channels").font(t.ty.section).color(t.muted));
        if feed.is_owner {
            channels_header = channels_header.child(
                row()
                    .key("phone-nav/channels/add")
                    .size(22.0, 22.0)
                    .radius(6.0)
                    .center()
                    .hover_fill(card_hover)
                    .role("button")
                    .label("Set up a channel")
                    .focusable(sidebar_focus)
                    .on_press(|s: &mut State| {
                        s.sidebar_open = false;
                        s.open_setup_channel();
                    })
                    .child(icon(&glyphs::PLUS, 14.0).color(t.muted)),
            );
        }
        let channel_rows: Vec<El> = feed
            .channels
            .iter()
            .map(|ch| {
                let cid = ch.id.clone();
                let dot_color = match ch.status.as_str() {
                    "connected" => rune::color::hex("#22c55e").unwrap_or(t.success),
                    "paused" => t.muted,
                    _ => rune::color::hex("#f59e0b").unwrap_or(t.warning),
                };
                let lead = row()
                    .size(26.0, 26.0)
                    .center()
                    .child(crate::avatar::channel_badge(&ch.kind, 22.0))
                    .child(
                        el().size(8.0, 8.0)
                            .radius(4.0)
                            .fill(dot_color)
                            .border(1.5, grouped_bg)
                            .absolute(18.0, 18.0),
                    );
                row()
                    .key(format!("phone-nav/channel/{cid}"))
                    .w_full()
                    .h(46.0)
                    .px(14.0)
                    .gap(12.0)
                    .center_y()
                    .hover_fill(card_hover)
                    .role("button")
                    .label(format!("{} {}", ch.name, ch.trigger_tag))
                    .focusable(sidebar_focus)
                    .on_press(move |s: &mut State| s.go(Route::Channel(cid.clone())))
                    .child(lead)
                    .child(
                        text(if ch.trigger_tag.trim().is_empty() {
                            ch.name.clone()
                        } else {
                            ch.trigger_tag.clone()
                        })
                            .font(row_font)
                            .color(t.text)
                            .grow(1.0)
                            .truncate(),
                    )
            })
            .collect();
        content = content.child(channels_header);
        if !channel_rows.is_empty() {
            content = content.child(section_group(channel_rows));
        }
    }

    let apps: Vec<&feed_model::Actor> = feed.apps();
    if !apps.is_empty() {
        let app_rows: Vec<El> = apps
            .into_iter()
            .map(|actor| {
                let id = actor.id.clone();
                row()
                    .key(format!("phone-nav/actor/{id}"))
                    .w_full()
                    .h(46.0)
                    .px(14.0)
                    .gap(12.0)
                    .center_y()
                    .hover_fill(card_hover)
                    .role("button")
                    .label(actor.name.clone())
                    .focusable(sidebar_focus)
                    .on_press(move |s: &mut State| s.go(Route::Profile(id.clone())))
                    .child(avatar(s, actor, 26.0, t))
                    .child(
                        text(actor.name.clone())
                            .font(row_font)
                            .color(t.text)
                            .grow(1.0)
                            .truncate(),
                    )
            })
            .collect();
        content = content
            .child(section_title("Apps"))
            .child(section_group(app_rows));
    }

    let settings_active = s.route == Route::Settings;
    let mut settings_footer = col()
        .w_full()
        .px(8.0)
        .pt(8.0)
        .pb(bottom.max(16.0))
        .border_sides([1.0, 0.0, 0.0, 0.0], t.line)
        .on_press(|_: &mut State| {});
    if let Some(action) = s.services.sidebar_action() {
        settings_footer = settings_footer.child(
            row()
                .key(format!("phone-nav/{}", action.id))
                .w_full()
                .h(44.0)
                .px(14.0)
                .gap(12.0)
                .center_y()
                .fill(Color::TRANSPARENT)
                .role("button")
                .label(action.description)
                .focusable(sidebar_focus)
                .on_press(move |s: &mut State| {
                    s.sidebar_open = false;
                    (action.run)(s);
                })
                .child(icon_slot(action.icon, 19.0, t.link))
                .child(text(action.label).font(row_font).color(t.muted).grow(1.0)),
        );
    }
    let settings_tint = if settings_active { t.text } else { t.muted };
    settings_footer = settings_footer.child(
        row()
            .key("phone-nav/settings")
            .w_full()
            .h(46.0)
            .px(14.0)
            .gap(12.0)
            .center_y()
            .fill(Color::TRANSPARENT)
            .role("button")
            .label("Settings")
            .focusable(sidebar_focus)
            .on_press(|s: &mut State| {
                s.sidebar_open = false;
                s.go(Route::Settings);
            })
            .child(icon_slot(&glyphs::SETTINGS, 19.0, settings_tint))
            .child(
                text("Settings")
                    .font(if settings_active {
                        TextStyle::new(16.0, 600.0)
                    } else {
                        row_font
                    })
                    .color(settings_tint)
                    .grow(1.0),
            ),
    );

    let bg_fade = el()
        .key("phone/sidebar-bg")
        .w_full()
        .h_full()
        .absolute(0.0, 0.0)
        .inert()
        .a11y_hidden()
        .linear_gradient(
            std::f32::consts::FRAC_PI_2,
            [
                (0.00, grouped_bg.alpha(1.0)),
                (0.56, grouped_bg.alpha(1.0)),
                (0.64, grouped_bg.alpha(0.97)),
                (0.72, grouped_bg.alpha(0.88)),
                (0.80, grouped_bg.alpha(0.70)),
                (0.87, grouped_bg.alpha(0.44)),
                (0.93, grouped_bg.alpha(0.18)),
                (0.97, grouped_bg.alpha(0.05)),
                (1.00, grouped_bg.alpha(0.0)),
            ],
        );

    let scroll_col = col()
        .key("phone/sidebar-scroll")
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .scroll(ScrollSpec::default())
        .on_press(|_: &mut State| {})
        .child(content);

    let drawer_col = col()
        .w(drawer_w)
        .h_full()
        .role("navigation")
        .label(format!("{} navigation", s.layout.name))
        .child(scroll_col)
        .child(settings_footer);

    // Tapping the exposed strip to the right of the drawer closes it, while horizontal swipes
    // started here are claimed by `phone/sidebar`'s `claims_drag_axis(true)` handler.
    let right_dismiss = el()
        .key("phone/sidebar-dismiss")
        .grow(1.0)
        .h_full()
        .role("button")
        .label("Close menu")
        .on_press(|s: &mut State| {
            s.sidebar_open = false;
            s.sidebar_drag = None;
            s.settings_open = false;
            s.workspace_menu_open = false;
        });

    row()
        .key("phone/sidebar")
        .w(overlay_w)
        .h_full()
        .absolute(0.0, 0.0)
        .child(bg_fade)
        .child(drawer_col)
        .child(right_dismiss)
}

/// Fade the scrolling content behind the controls and the home indicator.
fn floating_tab_bar(s: &State, feed: &FeedState, t: &Theme, height: f32, bar_bottom: f32) -> El {
    let unread = s.unread_notifications(feed);
    let active_pill_fill = if t.dark {
        Color::WHITE.alpha(0.14)
    } else {
        Color::BLACK.alpha(0.075)
    };
    let hover_pill_fill = if t.dark {
        Color::WHITE.alpha(0.07)
    } else {
        Color::BLACK.alpha(0.04)
    };
    let inactive_ink = t.text.alpha(0.82);

    let tab = |key: &str, glyph: &'static Icon, label: &str, on: bool, badge: usize| {
        let mut mark = row().size(44.0, 44.0).center().child(
            icon(if on { solid(glyph) } else { glyph }, 24.0).color(if on {
                t.text
            } else {
                inactive_ink
            }),
        );
        if badge > 0 {
            mark = mark.child(count_badge(badge, t).absolute(23.0, 3.0));
        }
        let mut slot = row()
            .key(key.to_owned())
            .grow(1.0)
            .h(52.0)
            .radius(26.0)
            .continuous_corners()
            .center()
            .role("tab")
            .label(label.to_owned())
            .checked(on)
            .focusable(true);
        if on {
            slot = slot.child(
                el().key("phone/tab-indicator")
                    .w_full()
                    .h_full()
                    .absolute(0.0, 0.0)
                    .radius(26.0)
                    .continuous_corners()
                    .fill(active_pill_fill)
                    .matched("phone/tab-indicator")
                    .matched_in_place()
                    .matched_motion(Spring::new(0.28, 0.14)),
            );
        } else {
            slot = slot.hover_fill(hover_pill_fill);
        }
        slot.child(mark)
    };

    let in_spaces = matches!(s.route, Route::Spaces)
        || matches!(&s.route, Route::Profile(id) if feed.actor(id).is_some_and(|a| a.is_space()));

    let glass_fill = if t.dark {
        hex("#1c1c1e").unwrap_or(t.surface).alpha(0.76)
    } else {
        Color::WHITE.alpha(0.78)
    };
    let glass_border = if t.dark {
        Color::WHITE.alpha(0.14)
    } else {
        Color::BLACK.alpha(0.08)
    };
    let pill_h = 62.0;
    let fade_h = 28.0;
    let bottom_h = fade_h + pill_h + bar_bottom;

    row()
        .key("phone/tabs-wrap")
        .w_full()
        .h(bottom_h)
        .pt(fade_h)
        .px(16.0)
        .absolute(0.0, (height - bottom_h).max(0.0))
        .linear_gradient(
            std::f32::consts::PI,
            [
                (0.0, t.canvas.alpha(0.0)),
                (fade_h / bottom_h, t.canvas.alpha(0.85)),
                (0.5, t.canvas),
                (1.0, t.canvas),
            ],
        )
        .child(
            row()
                .key("tabs")
                .w_full()
                .h(pill_h)
                .px(5.0)
                .center_y()
                .radius(pill_h / 2.0)
                .continuous_corners()
                .backdrop_blur(20.0)
                .fill(glass_fill)
                .border(1.0, glass_border)
                .shadow(
                    8.0,
                    28.0,
                    Color::BLACK.alpha(if t.dark { 0.44 } else { 0.13 }),
                )
                .role("tablist")
                .child(
                    tab("tab/feed", &glyphs::HOME, "Feed", s.route == Route::Feed, 0)
                        .on_press(|s: &mut State| s.go(Route::Feed)),
                )
                .child(
                    tab("tab/spaces", &glyphs::SQUARE, "Spaces", in_spaces, 0)
                        .on_press(|s: &mut State| s.go(Route::Spaces)),
                )
                .child(
                    row()
                        .key("tab/new")
                        .grow(1.0)
                        .h(52.0)
                        .radius(26.0)
                        .continuous_corners()
                        .center()
                        .hover_fill(hover_pill_fill)
                        .role("button")
                        .label("New post")
                        .focusable(true)
                        .on_press_tx(|s: &mut State, tx| {
                            s.open_new_composer(None);
                            tx.focus_when_shown("composer/input", false);
                        })
                        .child(icon(&glyphs::PLUS, 24.0).color(inactive_ink)),
                )
                .child(
                    tab(
                        "tab/activity",
                        &glyphs::BELL,
                        "Activity",
                        s.route == Route::Activity,
                        unread,
                    )
                    .on_press(|s: &mut State| s.go(Route::Activity)),
                )
                .child(
                    tab(
                        "tab/search",
                        &glyphs::SEARCH,
                        "Search",
                        s.route == Route::Search,
                        0,
                    )
                    .on_press(|s: &mut State| s.go(Route::Search)),
                ),
        )
}

fn offline_banner(why: &str, t: &Theme) -> El {
    row()
        .key("offline")
        .w_full()
        .px(24.0)
        .py(10.0)
        .gap(8.0)
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .child(icon(&glyphs::OFFLINE, 18.0).color(t.muted))
        .child(
            text(format!("{why} Showing what was read last."))
                .font(t.ty.small)
                .color(t.muted)
                .wrap()
                .grow(1.0)
                .shrink(),
        )
        .child(
            text("Try again")
                .key("offline/retry")
                .font(t.ty.small_strong)
                .color(t.link)
                .role("button")
                .focusable(true)
                .on_press(|s: &mut State| crate::link::read_feed(s)),
        )
}

fn toast(message: &str, t: &Theme, width: f32, top: f32) -> El {
    let w = 380.0_f32.min(width - 32.0);
    row()
        .key("toast")
        .w(w)
        .absolute(width - w - 16.0, top + 16.0)
        .px(16.0)
        .py(12.0)
        .gap(12.0)
        .center_y()
        .radius(16.0)
        .fill(t.surface)
        .border(1.0, t.line)
        .shadow(10.0, 32.0, Color::BLACK.alpha(0.28))
        .role("status")
        .child(
            text(message.to_owned())
                .font(t.ty.body)
                .color(t.text)
                .wrap()
                .grow(1.0)
                .shrink(),
        )
        .child(
            icon_button("toast/close", &glyphs::CLOSE, "Dismiss", t)
                .on_press(|s: &mut State| s.notice = None),
        )
}

/// Full-bleed native onboarding & pre-feed status screen (sign-in, connecting, code fallback, offline).
fn status(
    s: &State,
    t: &Theme,
    height: f32,
    top: f32,
    bottom: f32,
    keyboard: f32,
    reduced_motion: bool,
) -> El {
    if matches!(s.link, Link::Connecting | Link::Sample | Link::Live) {
        return s.services.splash(t, reduced_motion);
    }

    type Action = Option<(&'static str, fn(&mut State, &mut rune::Tx))>;
    let is_signed_out = matches!(s.link, Link::SignedOut { .. });
    let is_signing_in = matches!(s.link, Link::SigningIn);
    let remote_sign_in = match &s.link {
        Link::RemoteSignIn {
            url,
            copied,
            busy,
            error,
        } => Some((url.clone(), *copied, *busy, error.clone())),
        _ => None,
    };
    let is_remote = remote_sign_in.is_some();
    let problem_banner = match &s.link {
        Link::SignedOut { problem } => problem.clone(),
        Link::RemoteSignIn { error, .. } => error.clone(),
        _ => None,
    };

    let (heading, body, action): (&str, String, Action) = match &s.link {
        Link::Sample | Link::Connecting | Link::Live => (
            s.layout.name,
            "Opening your Zo Cloud…".into(),
            None,
        ),
        Link::SignedOut { .. } => (
            s.layout.name,
            s.services.tagline().into(),
            Some(("Continue with Zo", link::sign_in)),
        ),
        Link::SigningIn => (
            s.layout.name,
            if cfg!(target_os = "ios") {
                format!("Approve {} in Safari — you’ll return here automatically.", s.layout.name)
            } else {
                format!("Approve {} in the browser tab that just opened.", s.layout.name)
            },
            Some((
                "Cancel",
                |s: &mut State, _: &mut rune::Tx| s.link = Link::SignedOut { problem: None },
            )),
        ),
        Link::RemoteSignIn { .. } => (
            "Sign in with code",
            if cfg!(target_os = "ios") {
                format!("Approve {} in Safari or on another device, then paste the code below.", s.layout.name)
            } else {
                "Open this link on another device, approve Zo, then paste the code below.".into()
            },
            None,
        ),
        Link::NotSetUp => (
            "Cloud setup required",
            "A Cloud owner sets up the adapter once for everyone. If it’s already installed, check again.".into(),
            Some(("Check again", |s: &mut State, _: &mut rune::Tx| link::recheck_setup(s))),
        ),
        Link::Offline(why) => (
            "Couldn’t connect",
            why.clone(),
            Some(("Try again", |s: &mut State, _: &mut rune::Tx| link::start(s))),
        ),
    };

    let kb_open = keyboard > 0.0;
    let is_brand_hero = is_signed_out || is_signing_in || matches!(s.link, Link::Connecting | Link::Sample | Link::Live);

    let title_style = rune::TextStyle {
        size: if is_brand_hero { 33.0 } else if kb_open { 22.0 } else { 26.0 },
        line_height: if is_brand_hero { 38.0 } else if kb_open { 28.0 } else { 32.0 },
        weight: 700.0,
        tracking: if is_brand_hero { -0.75 } else { -0.45 },
        ..t.ty.title
    };
    let subtitle_style = rune::TextStyle {
        size: 15.0,
        line_height: 22.0,
        weight: 400.0,
        ..t.ty.body
    };

    let primary_hover = if t.dark {
        Color::WHITE.alpha(0.88)
    } else {
        Color::BLACK.alpha(0.84)
    };

    // Horizontal brand lockup: client mark to the left of the name (or screen heading).
    let logo_size = if is_brand_hero {
        if kb_open { 32.0 } else { 38.0 }
    } else if kb_open {
        24.0
    } else {
        28.0
    };
    let brand_row = row()
        .gap(11.0)
        .center_y()
        .child(icon(s.services.logo(), logo_size).color(t.text))
        .child(
            text(heading)
                .font(title_style)
                .color(t.text)
                .role("heading"),
        );

    let mut hero = col()
        .key("status")
        .w_full()
        .max_w(380.0)
        .items_center()
        .gap(if kb_open { 10.0 } else { 14.0 })
        .child(brand_row);

    if is_signing_in {
        hero = hero.child(
            row()
                .px(11.0)
                .py(5.0)
                .gap(7.0)
                .center_y()
                .radius(99.0)
                .fill(Theme::mix(t.accent, 0.14, t.canvas))
                .border(1.0, Theme::mix(t.accent, 0.28, t.canvas))
                .child(el().size(7.0, 7.0).radius(3.5).fill(t.accent))
                .child(
                    text("Waiting for approval")
                        .font(t.ty.tiny)
                        .color(t.link),
                ),
        );
    }

    if !body.is_empty() {
        hero = hero.child(
            text(body)
                .font(subtitle_style)
                .color(t.muted)
                .wrap()
                .max_w(300.0)
                .align(rune::Align::Center),
        );
    }

    if let Some(err) = problem_banner {
        hero = hero.child(
            row()
                .w_full()
                .mt(2.0)
                .px(14.0)
                .py(10.0)
                .gap(9.0)
                .center_y()
                .radius(14.0)
                .continuous_corners()
                .fill(Theme::mix(t.danger, 0.12, t.canvas))
                .border(1.0, Theme::mix(t.danger, 0.26, t.canvas))
                .child(icon(&glyphs::ALERT, 16.0).color(t.danger))
                .child(
                    text(err)
                        .font(t.ty.small)
                        .color(t.danger)
                        .wrap()
                        .grow(1.0)
                        .shrink(),
                ),
        );
    }

    // Desktop QR code when signing in from another device.
    if let Some((ref remote_url, copied, _, _)) = remote_sign_in
        && !cfg!(target_os = "ios")
        && !kb_open
    {
        let copy_url = remote_url.clone();
        hero = hero.child(
            col()
                .w_full()
                .mt(4.0)
                .padding(14.0)
                .gap(10.0)
                .items_center()
                .radius(18.0)
                .continuous_corners()
                .fill(t.raised)
                .border(1.0, t.line)
                .child(crate::qr::qr_card(remote_url, 148.0, t))
                .child(
                    row()
                        .key("status/remote/copy-url")
                        .w_full()
                        .h(36.0)
                        .px(14.0)
                        .radius(10.0)
                        .center()
                        .fill(t.surface)
                        .hover_fill(t.hover)
                        .border(1.0, t.line)
                        .role("button")
                        .label("Copy sign-in link")
                        .focusable(true)
                        .on_press_tx(move |s: &mut State, tx| {
                            tx.copy(copy_url.clone());
                            if let Link::RemoteSignIn { copied, .. } = &mut s.link {
                                *copied = true;
                            }
                            s.show_notice("Copied sign-in link");
                        })
                        .child(
                            text(if copied {
                                "Copied sign-in link!"
                            } else {
                                "Copy sign-in link"
                            })
                            .font(t.ty.small_strong)
                            .color(t.text),
                        ),
                ),
        );
    }

    // Bottom thumb-zone dock.
    let mut dock = col()
        .w_full()
        .max_w(380.0)
        .items_center()
        .gap(12.0);

    if let Some((remote_url, _, busy, _)) = remote_sign_in {
        let open_url = remote_url.clone();
        dock = dock
            .child(
                row()
                    .key("status/remote/code-box")
                    .w_full()
                    .h(48.0)
                    .px(16.0)
                    .center_y()
                    .radius(14.0)
                    .continuous_corners()
                    .fill(t.raised)
                    .border(1.0, t.line)
                    .child(
                        rune::text_input(&s.remote_auth_code, t.ty.body)
                            .key("status/remote/code")
                            .single_line()
                            .label("Approval code")
                            .placeholder("Paste approval code", t.muted)
                            .color(t.text)
                            .w_full()
                            .on_edit(|s: &mut State| &mut s.remote_auth_code)
                            .on_submit(|s: &mut State, _| link::submit_remote_sign_in(s)),
                    ),
            )
            .child(
                row()
                    .key("status/remote/submit")
                    .w_full()
                    .h(50.0)
                    .px(20.0)
                    .radius(25.0)
                    .continuous_corners()
                    .center()
                    .fill(if busy { t.raised } else { t.text })
                    .hover_fill(if busy { t.raised } else { primary_hover })
                    .role("button")
                    .label("Finish sign-in")
                    .focusable(!busy)
                    .on_press(|s: &mut State| link::submit_remote_sign_in(s))
                    .child(
                        text(if busy {
                            "Signing in…"
                        } else {
                            "Finish sign-in"
                        })
                        .font(t.ty.body_strong)
                        .color(if busy { t.muted } else { t.canvas }),
                    ),
            );

        let mut links = row().gap(10.0).center_y();
        if cfg!(target_os = "ios") {
            links = links
                .child(
                    row()
                        .key("status/remote/open-browser")
                        .h(34.0)
                        .px(10.0)
                        .radius(10.0)
                        .center()
                        .hover_fill(t.raised)
                        .role("button")
                        .label("Open Safari")
                        .focusable(!busy)
                        .on_press_tx(move |_: &mut State, tx| {
                            tx.open_url(&open_url).ok();
                        })
                        .child(text("Open Safari").font(t.ty.small_strong).color(t.muted)),
                )
                .child(text("·").font(t.ty.small).color(t.muted.alpha(0.5)));
        }
        links = links.child(
            row()
                .key("status/remote/back")
                .h(34.0)
                .px(10.0)
                .radius(10.0)
                .center()
                .hover_fill(t.raised)
                .role("button")
                .label("Back")
                .focusable(!busy)
                .on_press(|s: &mut State| link::cancel_remote_sign_in(s))
                .child(text("Back").font(t.ty.small_strong).color(t.muted)),
        );
        dock = dock.child(links);
    } else if is_signing_in {
        if cfg!(target_os = "ios") {
            dock = dock.child(
                row()
                    .key("status/reopen-browser")
                    .w_full()
                    .h(50.0)
                    .px(20.0)
                    .radius(25.0)
                    .continuous_corners()
                    .center()
                    .fill(t.text)
                    .hover_fill(primary_hover)
                    .role("button")
                    .label("Open Safari again")
                    .focusable(true)
                    .on_press_tx(|s: &mut State, tx| link::reopen_sign_in_browser(s, tx))
                    .child(
                        text("Open Safari again")
                            .font(t.ty.body_strong)
                            .color(t.canvas),
                    ),
            );
            dock = dock.child(
                row()
                    .gap(10.0)
                    .center_y()
                    .child(
                        row()
                            .key("status/action")
                            .h(34.0)
                            .px(10.0)
                            .radius(10.0)
                            .center()
                            .hover_fill(t.raised)
                            .role("button")
                            .label("Cancel")
                            .focusable(true)
                            .on_press(|s: &mut State| s.link = Link::SignedOut { problem: None })
                            .child(text("Cancel").font(t.ty.small_strong).color(t.muted)),
                    )
                    .child(text("·").font(t.ty.small).color(t.muted.alpha(0.5)))
                    .child(
                        row()
                            .key("status/remote")
                            .h(34.0)
                            .px(10.0)
                            .radius(10.0)
                            .center()
                            .hover_fill(t.raised)
                            .role("button")
                            .label("Use code instead")
                            .focusable(true)
                            .on_press(|s: &mut State| link::start_remote_sign_in(s))
                            .child(
                                text("Use code instead")
                                    .font(t.ty.small_strong)
                                    .color(t.muted),
                            ),
                    ),
            );
        } else if let Some((label, act)) = action {
            dock = dock.child(
                row()
                    .key("status/action")
                    .w_full()
                    .h(46.0)
                    .px(20.0)
                    .radius(23.0)
                    .continuous_corners()
                    .center()
                    .fill(t.raised)
                    .hover_fill(t.hover)
                    .border(1.0, t.line)
                    .role("button")
                    .label(label)
                    .focusable(true)
                    .on_press_tx(act)
                    .child(text(label).font(t.ty.body_strong).color(t.text)),
            );
        }
    } else if let Some((label, act)) = action {
        dock = dock.child(
            row()
                .key("status/action")
                .w_full()
                .h(50.0)
                .px(20.0)
                .radius(25.0)
                .continuous_corners()
                .center()
                .fill(t.text)
                .hover_fill(primary_hover)
                .role("button")
                .label(label)
                .focusable(true)
                .on_press_tx(act)
                .child(text(label).font(t.ty.body_strong).color(t.canvas)),
        );
    }

    if s.link == Link::NotSetUp {
        let mut links = row().center_y().gap(12.);
        if let Some(origin) = s.origin() {
            let url = format!("{origin}/?setup=1&manage=1");
            links = links.child(
                row()
                    .key("status/setup")
                    .h(44.)
                    .center()
                    .role("button")
                    .label("Open Cloud setup")
                    .focusable(true)
                    .on_press_tx(move |_: &mut State, tx| {
                        tx.open_url(&url).ok();
                    })
                    .child(text("Open Cloud setup").font(t.ty.small_strong).color(t.link)),
            );
        }
        dock = dock.child(links.child(
            row()
                .key("status/sign-out")
                .h(44.)
                .center()
                .role("button")
                .label("Sign out")
                .focusable(true)
                .on_press(link::sign_out)
                .child(text("Sign out").font(t.ty.small_strong).color(t.muted)),
        ));
    }

    if is_signed_out {
        let demo_link = row()
            .key("status/demo")
            .h(34.0)
            .px(10.0)
            .radius(10.0)
            .center()
            .hover_fill(t.raised)
            .role("button")
            .label("Explore demo")
            .focusable(true)
            .on_press(|s: &mut State| {
                let handle = s.handle.take();
                let images = s.images.take();
                let appearance = s.appearance;
                *s = State::sample_with(s.layout);
                s.handle = handle;
                s.images = images;
                s.appearance = appearance;
                s.services.ready(s);
                crate::photos::want(s);
            })
            .child(text("Explore demo").font(t.ty.small_strong).color(t.muted));

        let mut links = row().gap(8.0).center_y().child(demo_link);
        if !cfg!(target_arch = "wasm32") {
            links = links
                .child(text("·").font(t.ty.small).color(t.muted.alpha(0.5)))
                .child(
                    row()
                        .key("status/remote")
                        .h(34.0)
                        .px(10.0)
                        .radius(10.0)
                        .center()
                        .hover_fill(t.raised)
                        .role("button")
                        .label("Sign in with code")
                        .focusable(true)
                        .on_press(|s: &mut State| link::start_remote_sign_in(s))
                        .child(
                            text("Sign in with code")
                                .font(t.ty.small_strong)
                                .color(t.muted),
                        ),
                );
        }
        dock = dock.child(links);
    }

    if (is_signed_out || is_signing_in || is_remote) && !kb_open {
        let host = s
            .net
            .as_ref()
            .map(|n| {
                n.server
                    .origin
                    .trim_start_matches("https://")
                    .trim_start_matches("http://")
            })
            .filter(|h| !h.is_empty())
            .unwrap_or("your Zo Cloud");
        dock = dock.child(
            text(format!("Connects to {host}"))
                .font(t.ty.tiny)
                .color(t.muted.alpha(0.7)),
        );
    }

    // Subtle top-right appearance switcher so users can toggle Dark / Light / Auto on sign-in.
    let mode_label = match s.appearance {
        Appearance::System => "Auto",
        Appearance::Light => "Light",
        Appearance::Dark => "Dark",
    };
    let theme_glyph = if t.dark { &glyphs::MOON } else { &glyphs::SUN };
    let top_bar = row()
        .w_full()
        .px(20.0)
        .pt(top.max(14.0))
        .pb(8.0)
        .center_y()
        .child(el().grow(1.0))
        .child(
            row()
                .key("status/theme")
                .h(32.0)
                .px(11.0)
                .gap(6.0)
                .center_y()
                .radius(16.0)
                .continuous_corners()
                .fill(t.raised)
                .border(1.0, t.line)
                .hover_fill(t.hover)
                .role("button")
                .label(format!("Appearance: {mode_label}"))
                .focusable(true)
                .on_press(|s: &mut State| {
                    s.appearance = match s.appearance {
                        Appearance::System => Appearance::Light,
                        Appearance::Light => Appearance::Dark,
                        Appearance::Dark => Appearance::System,
                    };
                })
                .child(icon(theme_glyph, 14.0).color(t.muted))
                .child(text(mode_label).font(t.ty.tiny).color(t.muted)),
        );

    let top_bar_h = top.max(14.0) + 40.0;
    let pad_bottom = if kb_open {
        keyboard + 10.0
    } else {
        bottom.max(18.0)
    };
    let avail_h = (height - top_bar_h - pad_bottom).max(120.0);

    // Full-bleed layout: hero floats cleanly in the upper-middle, action dock sits in the thumb zone.
    let mut inner = col()
        .w_full()
        .min_h(avail_h)
        .px(24.0)
        .pt(if kb_open { 10.0 } else { 16.0 })
        .pb(if kb_open { 12.0 } else { 14.0 })
        .items_center()
        .gap(if kb_open { 16.0 } else { 24.0 });

    if kb_open {
        inner = inner.child(hero).child(dock);
    } else {
        inner = inner
            .child(el().grow(1.0).min_h(16.0))
            .child(hero)
            .child(el().grow(1.25).min_h(24.0))
            .child(dock);
    }

    col().w_full().h_full().fill(t.canvas).child(top_bar).child(
        col()
            .w_full()
            .grow(1.0)
            .min_h(0.0)
            .pb(pad_bottom)
            .child(
                col()
                    .key("status/scroll")
                    .w_full()
                    .grow(1.0)
                    .min_h(0.0)
                    .scroll(ScrollSpec::default())
                    .child(inner),
            ),
    )
}

/// Global keyboard shortcuts (window-wide capture, plus mirrored in macOS native menus).
pub fn handle_key(s: &mut State, ev: &KeyEvent, tx: &mut Tx) -> bool {
    crate::link::note_interaction(s);
    if ev.key == Key::Escape {
        if s.media_menu.is_some() {
            s.media_menu = None;
            return true;
        }
        if crate::composer::dismiss_active_suggestions(s) {
            return true;
        }
        if s.modal.is_some() {
            let busy = s.composer.as_ref().is_some_and(|c| c.busy);
            if !busy {
                s.close_modal();
            }
            return true;
        }
        if s.any_popover_open() {
            s.close_popovers();
            return true;
        }
        if s.sidebar_open {
            s.sidebar_open = false;
            return true;
        }
        return false;
    }

    if let Some(crate::Modal::Media { items, index }) = &s.modal {
        let active_video = items
            .get(*index)
            .filter(|m| m.is_video)
            .map(|m| m.url.clone());
        let multi = items.len() > 1;
        match &ev.key {
            Key::Left => {
                if multi {
                    return modals::step_media_lightbox(s, -1);
                }
                if let Some(url) = active_video {
                    let t = s.videos.get(&url).map(|c| c.time()).unwrap_or(0.0);
                    crate::video::seek(s, &url, (t - 5.0).max(0.0), false);
                    return true;
                }
            }
            Key::Right => {
                if multi {
                    return modals::step_media_lightbox(s, 1);
                }
                if let Some(url) = active_video {
                    let t = s.videos.get(&url).map(|c| c.time()).unwrap_or(0.0);
                    crate::video::seek(s, &url, t + 5.0, false);
                    return true;
                }
            }
            Key::Text(t) if t == " " => {
                if let Some(url) = active_video {
                    crate::video::toggle_play(s, &url);
                    return true;
                }
            }
            Key::Text(t) if t.eq_ignore_ascii_case("m") => {
                if let Some(url) = active_video {
                    crate::video::toggle_mute(s, &url);
                    return true;
                }
            }
            _ => {}
        }
    }

    if ev.key == Key::Enter && (ev.mods.cmd || ev.mods.ctrl) && !ev.mods.alt && !ev.mods.shift {
        if s.composer.is_some() {
            s.submit_composer();
            return true;
        }
        if s.modal.is_none() && s.reply.as_ref().is_some_and(|r| r.open) {
            s.submit_inline_reply();
            return true;
        }
    }

    if s.feed.is_none() || ev.mods.shift || ev.mods.alt || s.modal.is_some() {
        return false;
    }

    #[cfg(not(target_arch = "wasm32"))]
    if ev.is_command('n') {
        open_new_post(s, tx);
        return true;
    }
    if ev.is_command('k') {
        open_search(s, tx);
        return true;
    }
    #[cfg(not(target_arch = "wasm32"))]
    if ev.is_command('r') && s.net.is_some() {
        refresh_feed(s, tx);
        return true;
    }
    if ev.is_command(',') {
        toggle_settings(s, tx);
        return true;
    }
    if ev.is_command('1') {
        s.select_topic(None);
        s.go(Route::Feed);
        return true;
    }
    if ev.is_command('2') {
        s.go(Route::Spaces);
        return true;
    }
    if ev.is_command('3') {
        s.go(Route::Activity);
        return true;
    }
    if ev.is_command('4') {
        s.go(Route::Contacts);
        return true;
    }
    if ev.is_command('5') {
        if let Some(me_id) = s.feed.as_ref().map(|f| f.me.id.clone()) {
            s.go(Route::Profile(me_id));
        }
        return true;
    }
    false
}

pub fn open_new_post(s: &mut State, tx: &mut Tx) {
    if s.feed.is_none() || s.modal.is_some() {
        return;
    }
    s.open_new_composer(None);
    tx.focus_when_shown("composer/input", false);
}

pub fn open_search(s: &mut State, tx: &mut Tx) {
    if s.feed.is_none() || s.modal.is_some() {
        return;
    }
    s.go(Route::Search);
    tx.focus_when_shown("search/input", false);
}

pub fn refresh_feed(s: &mut State, _tx: &mut Tx) {
    if s.net.is_some() {
        link::reset_digest(s);
        link::read_feed(s);
        s.show_notice("Refreshing…");
    }
}

pub fn toggle_settings(s: &mut State, _tx: &mut Tx) {
    if s.feed.is_none() || s.modal.is_some() {
        return;
    }
    s.close_popovers();
    s.sidebar_open = false;
    if s.route == Route::Settings {
        s.go_back();
    } else {
        s.go(Route::Settings);
    }
}

pub fn icon_button(key: &str, glyph: &'static Icon, label: &str, t: &Theme) -> El {
    row()
        .key(key.to_owned())
        .size(44.0, 44.0)
        .radius(8.0)
        .center()
        .role("button")
        .label(label.to_owned())
        .focusable(true)
        .hover_fill(t.raised)
        .child(icon(glyph, 24.0).color(t.text))
}

/// The web's 1-point rule between Posts and rows.
pub fn rule(t: &Theme) -> El {
    el().w_full().h(1.0).fill(t.line).hairline()
}

/// The filled form of a glyph, for what is selected (as the web fills Feed, Profile and
/// Activity).
fn solid(glyph: &'static Icon) -> &'static Icon {
    match glyph.name {
        "zf-home" => &glyphs::HOME_FILLED,
        "zf-bell" => &glyphs::BELL_FILLED,
        "zf-profile" => &glyphs::PROFILE_FILLED,
        _ => glyph,
    }
}
