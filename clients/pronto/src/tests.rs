use super::*;
use feed_ui::{Route, view};

#[test]
fn reusing_the_feed_view_does_not_install_product_services() {
    let mut remix = State::sample_for::<Feed>();
    let mut shipping = State::sample_with(layout());
    assert!(remix.services_mut::<Product>().is_none());
    assert!(product(&mut shipping).local_channels());
    assert!(product(&mut shipping).downloads().is_some());
    assert_eq!(
        product(&mut shipping).docs_url("").as_deref(),
        Some("/docs")
    );

    remix.feed = None;
    remix.link = Link::Connecting;
    let mut rt = rune::Runtime::new(remix, view, (390., 844.), rune::Env::new(false, 2.));
    rt.frame(1. / 60.);
    assert!(rt.presented("status/connecting").is_some());
    assert!(rt.presented("status/loading-mark").is_none());
}

#[test]
fn product_settings_show_the_icon_and_install_available_updates() {
    let mut s = State::sample_with(layout());
    s.sidebar_open = true;
    s.go(Route::Settings);
    let mut rt = rune::Runtime::new(s, view, (1280.0, 860.0), rune::Env::new(false, 2.0));
    rt.frame(1.0 / 60.0);
    assert!(rt.presented("nav/update").is_none());
    assert!(rt.presented("settings/update").is_none());
    // When a newer download is available, both the sidebar indicator and Settings card appear.
    rt.update(|s, _| {
        product(s).available_update = Some(app_update::AvailableUpdate {
            version: "0.1.2345".into(),
            build: 234501,
            download_url:
                "https://github.com/eabnelson/pronto/releases/download/v0.1.2345/Pronto.dmg".into(),
        });
    });
    rt.frame(1.0 / 60.0);
    assert!(rt.presented("nav/update").is_some());
    assert!(rt.presented("settings/update").is_some());
    assert_eq!(
        product(&mut rt.state).update_install,
        app_update::UpdateInstallState::Idle
    );
    rt.update(|s, _| {
        product(s).update_install = app_update::UpdateInstallState::Downloading;
    });
    rt.frame(1.0 / 60.0);
    rt.click("settings/update");
    rt.frame(1.0 / 60.0);
    assert_eq!(
        product(&mut rt.state).update_install,
        app_update::UpdateInstallState::Downloading
    );
    rt.update(|s, _| {
        product(s).update_install = app_update::UpdateInstallState::Ready;
    });
    rt.frame(1.0 / 60.0);
    assert_eq!(
        settings::sidebar_action(product(&mut rt.state))
            .unwrap()
            .label,
        "Restart now"
    );
    assert!(rt.presented("settings/update").is_some());

    // On macOS, desktop App Icon options render and toggle AppIconStyle.
    if cfg!(target_os = "macos") {
        assert!(rt.presented("settings/icon/light").is_some());
        assert!(rt.presented("settings/icon/dark").is_some());
        assert_eq!(
            app_icon::AppIconStyle::parse("dark"),
            Some(app_icon::AppIconStyle::Dark)
        );
        assert_eq!(
            app_icon::AppIconStyle::parse("light"),
            Some(app_icon::AppIconStyle::Light)
        );
        assert_eq!(
            app_icon::AppIconStyle::parse("next"),
            Some(app_icon::AppIconStyle::Next)
        );
    }
}

#[test]
fn connecting_splash_uses_animated_wavy_pronto_mark_matching_web() {
    let mut state = State::sample_with(layout());
    state.feed = None;
    state.link = Link::Connecting;
    let mut rt = rune::Runtime::new(state, view, (900.0, 600.0), rune::Env::new(false, 2.0));
    rt.set_system_reduced_motion(false);
    rt.frame(1.0 / 60.0);

    let (mark, _) = rt
        .presented("status/loading-mark")
        .expect("animated loading mark presented while connecting");
    assert!(
        (mark[2] - loader::MARK_SIZE).abs() < 0.5 && (mark[3] - loader::MARK_SIZE).abs() < 0.5,
        "loading mark should be 80×80 matching web, got {}×{}",
        mark[2],
        mark[3]
    );
    assert!(
        ((mark[0] + mark[2] * 0.5) - 450.0).abs() < 1.0
            && ((mark[1] + mark[3] * 0.5) - 300.0).abs() < 1.0,
        "loading mark should be centered in viewport, got rect {mark:?}"
    );

    let (w0_start, _) = rt
        .presented("status/loading-wave-0-track")
        .expect("upper wave track presented");
    let (cap0_start, _) = rt
        .presented("status/loading-cap-0l")
        .expect("upper left wave cap presented");
    assert!(rt.presented("status/loading-wave-1-track").is_some());
    assert!(rt.presented("status/loading-cap-1r").is_some());

    for _ in 0..20 {
        rt.frame(1.0 / 60.0);
    }
    let (w0_later, _) = rt
        .presented("status/loading-wave-0-track")
        .expect("upper wave track still presented");
    let (cap0_later, _) = rt
        .presented("status/loading-cap-0l")
        .expect("upper left wave cap still presented");
    assert!(
        (w0_later[0] - w0_start[0]).abs() > 1.0,
        "wave track should slide horizontally across frames ({} -> {})",
        w0_start[0],
        w0_later[0]
    );
    assert!(
        (cap0_later[1] - cap0_start[1]).abs() > 0.5,
        "wave end cap should bob vertically in sync ({} -> {})",
        cap0_start[1],
        cap0_later[1]
    );

    // Under Reduce Motion, fall back to the static Pronto mark without animated waves.
    let mut rm_state = State::sample_with(layout());
    rm_state.feed = None;
    rm_state.link = Link::Connecting;
    let mut rm_rt = rune::Runtime::new(rm_state, view, (900.0, 600.0), rune::Env::new(true, 2.0));
    rm_rt.set_system_reduced_motion(true);
    rm_rt.frame(1.0 / 60.0);
    assert!(rm_rt.presented("status/loading-mark").is_some());
    assert!(
        rm_rt.presented("status/loading-wave-0-track").is_none(),
        "reduced motion should render static mark without wave tracks"
    );
}
