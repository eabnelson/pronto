use client_views::{board::Board, chat::Chat};
use feed_ui::{Modal, Route, State, view};
use rune::{Env, Runtime, TextEdit};

#[test]
fn social_home_opens_the_shared_composer() {
    let mut rt = Runtime::new(
        State::sample_for::<social_feed::Feed>(),
        view,
        (1100., 800.),
        Env::new(false, 1.),
    );
    rt.frame(1. / 60.);
    rt.click("intake");
    rt.frame(1. / 60.);
    assert!(matches!(rt.state.modal, Some(Modal::Composer)));
}

#[test]
fn chat_keeps_drafts_in_their_space_and_opens_the_same_thread_on_mobile() {
    let mut rt = Runtime::new(
        State::sample_for::<Chat>(),
        view,
        (1100., 800.),
        Env::new(false, 1.),
    );
    let spaces = rt
        .state
        .feed
        .as_ref()
        .unwrap()
        .spaces()
        .iter()
        .map(|s| s.id.clone())
        .collect::<Vec<_>>();
    rt.frame(1. / 60.);
    rt.update(|s, _| s.quick_message = TextEdit::new("A draft"));
    rt.click(&format!("chat/space/{}", spaces[1]));
    rt.frame(1. / 60.);
    assert!(rt.state.quick_message.text.is_empty());
    rt.update(|s, _| s.quick_message = TextEdit::new("A message"));
    rt.frame(1. / 60.);
    rt.click("chat/send");
    rt.frame(1. / 60.);
    let post = &rt.state.feed.as_ref().unwrap().posts[0];
    assert_eq!(post.text, "A message");
    assert_eq!(post.destination.id, spaces[1]);
    let id = post.id.clone();
    rt.set_viewport((390., 750.), 2.);
    for _ in 0..30 {
        rt.frame(1. / 60.);
    }
    assert!(rt.presented("chat/input").is_some());
    rt.click(&format!("client/thread/{id}"));
    rt.frame(1. / 60.);
    assert_eq!(rt.state.route, Route::Thread(id.clone()));
    rt.update(move |s, _| {
        s.open_inline_reply(&id);
        s.reply.as_mut().unwrap().text = TextEdit::new("A reply");
        s.submit_inline_reply();
    });
    rt.frame(1. / 60.);
    assert_eq!(rt.state.feed.as_ref().unwrap().posts[0].text, "A reply");
    rt.click("client/back");
    rt.frame(1. / 60.);
    rt.click(&format!("chat/space/{}", spaces[0]));
    rt.frame(1. / 60.);
    assert_eq!(rt.state.quick_message.text, "A draft");
}

#[test]
fn board_moves_the_real_post_and_uses_the_shared_composer() {
    let mut rt = Runtime::new(
        State::sample_for::<Board>(),
        view,
        (1200., 850.),
        Env::new(false, 1.),
    );
    rt.frame(1. / 60.);
    let feed = rt.state.feed.as_ref().unwrap();
    let dest = feed.spaces()[1].id.clone();
    let root = feed
        .posts
        .iter()
        .find(|p| p.destination.home && !p.is_reply() && p.can.r#move)
        .unwrap()
        .id
        .clone();
    rt.click(&format!("board/move/{root}"));
    rt.frame(1. / 60.);
    assert!(matches!(rt.state.modal, Some(Modal::MovePost { .. })));
    rt.click(&format!("move/sp/{dest}"));
    rt.frame(1. / 60.);
    assert_eq!(
        rt.state
            .feed
            .as_ref()
            .unwrap()
            .post(&root)
            .unwrap()
            .destination
            .id,
        dest
    );
    rt.click(&format!("board/new/{dest}"));
    rt.frame(1. / 60.);
    assert!(matches!(rt.state.modal, Some(Modal::Composer)));
}

#[test]
fn standalone_templates_use_the_expected_workspace_queries() {
    use feed_core::Scope;
    let page = |name| {
        client_views::VIEWS
            .iter()
            .find(|v| v.name() == name)
            .unwrap()
            .page()
    };
    assert_eq!(page("Feed").scope(None, None), Scope::Latest);
    assert_eq!(page("Board").scope(None, None), Scope::Roots);
    let chat = page("Chat");
    assert_eq!(chat.scope(None, None), Scope::Latest);
    assert_eq!(chat.scope(Some("home"), None), Scope::Space("home".into()));
    assert_eq!(
        chat.scope(Some("home"), Some("news")),
        Scope::Topic("news".into())
    );
}
