//! Run with cargo run -p zo-feed-mac --example inbox. Uses the sample workspace.
use feed_ui::{ClientView, Config, HomePage, State, Theme, model::FeedState};
use rune::{El, ScrollSpec, col, text};

struct Inbox;

impl ClientView for Inbox {
    const NAME: &'static str = "Inbox";
    const PAGE: HomePage = HomePage::Roots;

    fn home(state: &State, feed: &FeedState, theme: &Theme, _: f32) -> El {
        let mut page = col()
            .w_full()
            .grow(1.)
            .padding(18.)
            .gap(12.)
            .scroll(ScrollSpec::default())
            .child(
                text(feed.studio_name.clone())
                    .font(theme.ty.title)
                    .color(theme.text),
            )
            .child(
                text("Settings")
                    .role("button")
                    .focusable(true)
                    .color(theme.link)
                    .on_press(|s: &mut State| s.go(feed_ui::Route::Settings)),
            );
        for post in feed.posts.iter().filter(|p| !p.is_reply()) {
            let id = post.id.clone();
            let preview = feed_ui::components::post_summary(post);
            page = page.child(
                col()
                    .key(format!("inbox/{id}"))
                    .w_full()
                    .padding(12.)
                    .gap(6.)
                    .radius(12.)
                    .fill(theme.raised)
                    .hover_fill(theme.hover)
                    .role("button")
                    .focusable(true)
                    .label("Open discussion")
                    .on_press(move |s: &mut State| s.open_thread(&id))
                    .child(
                        text(format!("{} · {}", post.destination.name, post.author.name))
                            .font(theme.ty.small_strong)
                            .color(theme.muted)
                            .truncate(),
                    )
                    .child(
                        text(preview)
                            .font(theme.ty.body)
                            .color(theme.text)
                            .max_lines(2),
                    ),
            );
        }
        if feed.next_cursor.is_some() && !state.loading_more {
            page = page.child(
                text("Load older")
                    .color(theme.link)
                    .role("button")
                    .focusable(true)
                    .on_press(State::load_more),
            );
        }
        page
    }
}

fn main() {
    feed_ui::run_client::<Inbox>(Config::default());
}
