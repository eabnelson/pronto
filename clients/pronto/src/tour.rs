//! Landing page commands operate on the running sample, never a signed-in session.
use feed_ui::{Appearance, Link, ProfileTab, Route, State, model::WidgetDefinition};

#[cfg(target_arch = "wasm32")]
pub fn install(state: &State) {
    use wasm_bindgen::{JsValue, closure::Closure};
    let Some(handle) = state.handle.clone() else {
        return;
    };
    let action = Closure::<dyn Fn(String)>::new(move |id: String| {
        handle.update(move |s, tx| {
            if s.link != Link::Sample {
                return;
            }
            if run(s, &id) {
                if s.composer.is_some() {
                    tx.focus_when_shown("composer/input", false);
                }
            } else {
                s.show_notice("Finish your draft or close the current panel before continuing.");
            }
        });
    });
    // The frame owns the function and its handle for the lifetime of the demo.
    let _ = js_sys::Reflect::set(
        &js_sys::global(),
        &JsValue::from_str("__sampleAction"),
        &action.into_js_value(),
    );
}

pub(crate) fn run(s: &mut State, id: &str) -> bool {
    if s.link != Link::Sample {
        return false;
    }
    if matches!(id, "light" | "dark") {
        s.appearance = if id == "light" {
            Appearance::Light
        } else {
            Appearance::Dark
        };
        return true;
    }
    if s.composer.is_some()
        || s.modal.is_some()
        || s.reply
            .as_ref()
            .is_some_and(|r| r.open && !r.text.text.is_empty())
    {
        return false;
    }
    let Some(feed) = &s.feed else { return false };
    match id {
        "feed" => {
            s.select_topic(None);
            s.go(Route::Feed);
        }
        "spaces" => s.go(Route::Spaces),
        "people" => s.go(Route::Contacts),
        "search" => s.search_for("Draft"),
        "activity" => s.go(Route::Activity),
        "imessage" | "slack" | "whatsapp" => {
            let Some(ch) = feed.channels.iter().find(|ch| ch.kind == id) else {
                return false;
            };
            s.go(Route::Channel(ch.id.clone()));
        }
        "media" => {
            let Some(post) = feed
                .posts
                .iter()
                .find(|p| p.attachments().any(|a| a.is_image()))
            else {
                return false;
            };
            s.open_thread(&post.id.clone());
        }
        "files" | "sites" => {
            let Some(space) = feed.spaces().into_iter().find(|a| a.name == "Research") else {
                return false;
            };
            s.go(Route::Profile(space.id.clone()));
            s.select_profile_tab(
                ProfileTab::Resources,
                Some(if id == "files" { "file" } else { "website" }),
            );
        }
        "groceries" | "ask-poll" | "recap" => {
            let (space, prompt) = match id {
                "groceries" => (
                    "Savor",
                    "@Muse make a shared grocery checklist: limes, coconut milk, tofu, egg noodles, parsley",
                ),
                "ask-poll" => (
                    "Draft",
                    "@Gemini make a poll for team lunch: Tacos, Sushi, Pizza",
                ),
                _ => (
                    "Research",
                    "@Claude summarize the latest posts in this Space",
                ),
            };
            let Some(target) = feed
                .writable_spaces()
                .into_iter()
                .find(|a| a.name == space)
                .map(|a| a.id.clone())
            else {
                return false;
            };
            s.go(Route::Feed);
            s.open_new_composer(Some(target));
            let Some(c) = &mut s.composer else {
                return false;
            };
            c.text = rune::TextEdit::new(prompt);
        }
        _ => {
            let Some(post) = feed.posts.iter().find(|p| {
                p.parent_id.is_none()
                    && p.widgets().any(|w| {
                        !w.definition.is_closed(s.now_ms)
                            && match (&w.definition, id) {
                                (WidgetDefinition::Approval { .. }, "approval") => w.can_decide,
                                (WidgetDefinition::Schedule { .. }, "schedule")
                                | (WidgetDefinition::Event { .. }, "event")
                                | (WidgetDefinition::Form { .. }, "form")
                                | (WidgetDefinition::Poll { .. }, "poll")
                                | (WidgetDefinition::Checklist { .. }, "checklist") => {
                                    w.can_participate
                                }
                                _ => false,
                            }
                    })
            }) else {
                return false;
            };
            s.open_thread(&post.id.clone());
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_landing_page_action_reaches_a_real_sample_screen() {
        let steps: Vec<serde_json::Value> =
            serde_json::from_str(include_str!("../canvas/demo.json")).unwrap();
        let mut ids = std::collections::BTreeSet::new();
        for step in &steps {
            let id = step["id"].as_str().unwrap();
            assert!(ids.insert(id));
            let mut s = State::sample_with(crate::layout());
            assert!(run(&mut s, id), "{id}");
            if matches!(id, "files" | "sites") {
                let Route::Profile(key) = &s.route else {
                    panic!()
                };
                let kind = if id == "files" { "file" } else { "website" };
                assert!(
                    s.feed
                        .as_ref()
                        .unwrap()
                        .actor(key)
                        .unwrap()
                        .resources
                        .iter()
                        .any(|r| r.resource_type == kind)
                );
            }
            s.link = Link::Live;
            assert!(!run(&mut s, id));
        }
    }

    #[test]
    fn files_open_in_the_phone_and_desktop_layouts() {
        for size in [(390., 760.), (1280., 860.)] {
            let mut s = State::sample_with(crate::layout());
            assert!(run(&mut s, "files"));
            let mut rt = rune::Runtime::new(s, feed_ui::view, size, rune::Env::new(false, 2.));
            rt.frame(1. / 60.);
            rt.click("sres/row/res_research_synth");
            rt.frame(1. / 60.);
            assert!(rt.presented("resource/preview").is_some(), "{size:?}");
        }
    }

    #[test]
    fn changing_theme_keeps_a_draft_and_tours_never_overwrite_it() {
        let mut s = State::sample_with(crate::layout());
        assert!(run(&mut s, "groceries"));
        assert!(!run(&mut s, "ask-poll"));
        assert!(run(&mut s, "dark"));
        assert!(s.composer.unwrap().text.text.contains("limes"));
    }
}
