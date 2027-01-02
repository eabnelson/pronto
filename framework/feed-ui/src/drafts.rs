//! In-memory + persisted composer and inline-reply drafts.
//!
//! Keys are `"post:<space_id>"` for new posts and `"reply:<parent_id>"` for inline thread replies.
//! Persisted backing is scoped to `(origin, reader, workspace)` via `feed_client::drafts::DraftStore`
//! (AES-256-GCM encrypted on native, `sessionStorage` on Web).

use feed_client::drafts::DraftStore;

use crate::State;

pub(crate) fn post_key(space_id: &str) -> String {
    format!("post:{space_id}")
}

pub(crate) fn reply_key(parent_id: &str) -> String {
    format!("reply:{parent_id}")
}

/// Hydrates persisted drafts for the active workspace without overwriting any edits or clears
/// made while disk hydration is in flight.
pub(crate) fn open_workspace(s: &mut State) {
    s.persisted_drafts.clear();
    s.drafts_dirty.clear();
    s.drafts_loaded_gen = None;
    let Some(net) = &s.net else { return };
    let Some(session) = &net.session else { return };
    let Some(workspace) = net.client.id() else {
        return;
    };
    let Some(store) = DraftStore::new(&net.server, session, workspace) else {
        return;
    };
    let generation = net.generation;
    let handle = net.handle.clone();
    store.load(move |loaded| {
        handle.update_if(move |s, _| {
            if s.net
                .as_ref()
                .is_none_or(|n| n.generation != generation)
            {
                return false;
            }
            for (k, v) in loaded {
                if !s.drafts_dirty.contains(&k) {
                    s.persisted_drafts.entry(k).or_insert(v);
                }
            }
            s.drafts_loaded_gen = Some(generation);
            if !s.drafts_dirty.is_empty() {
                s.drafts_dirty.clear();
                flush(s);
            }
            false
        });
    });
}

pub(crate) fn get<'a>(s: &'a State, key: &str) -> Option<&'a str> {
    s.persisted_drafts
        .get(key)
        .map(String::as_str)
        .filter(|text| !text.trim().is_empty())
}

pub(crate) fn set(s: &mut State, key: String, text: &str) {
    let changed = if text.trim().is_empty() {
        s.persisted_drafts.remove(&key).is_some()
    } else if s.persisted_drafts.get(&key).map(String::as_str) == Some(text) {
        false
    } else {
        s.persisted_drafts.insert(key.clone(), text.to_owned());
        true
    };
    if changed {
        s.drafts_dirty.insert(key);
        maybe_flush(s);
    }
}

pub(crate) fn clear(s: &mut State, key: &str) {
    let existed = s.persisted_drafts.remove(key).is_some();
    // Mark dirty even if not yet hydrated so an in-flight `load` cannot resurrect a cleared draft.
    s.drafts_dirty.insert(key.to_owned());
    if existed {
        maybe_flush(s);
    }
}

pub(crate) fn clear_all(s: &mut State) {
    s.persisted_drafts.clear();
    s.drafts_dirty.clear();
    s.drafts_loaded_gen = None;
    DraftStore::clear_all();
}

fn maybe_flush(s: &mut State) {
    let current_gen = s.net.as_ref().map(|n| n.generation);
    if current_gen.is_some() && s.drafts_loaded_gen == current_gen {
        s.drafts_dirty.clear();
        flush(s);
    }
}

fn flush(s: &State) {
    let Some(net) = &s.net else { return };
    let Some(session) = &net.session else { return };
    let Some(workspace) = net.client.id() else {
        return;
    };
    let Some(store) = DraftStore::new(&net.server, session, workspace) else {
        return;
    };
    store.save(&s.persisted_drafts);
}
