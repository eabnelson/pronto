import Foundation
import UIKit

/// The Share Extension: Pronto's New post page over whichever app you share from, so you can pick
/// a Space, add a note and post without leaving it. Laid out like the app's own phone composer.
@objc(ShareViewController)
final class ShareViewController: UIViewController, UITextViewDelegate {

    // MARK: - State

    private let context = ShareContext.current()
    private var spaces: [ShareContext.Space] { context?.spaces ?? [] }
    private var selectedSpaceId = ""
    private var submission = UUID().uuidString
    private var sharedTitle: String?
    private var sharedURL: URL?
    private var sharedFiles: [SharedFile] = []
    /// Uploads that already succeeded, so a retry doesn't send them again.
    private var uploaded: [UUID: String] = [:]
    private var isPosting = false
    private var job: ShareJob?
    /// What the bar says while posting.
    private var postingLabel = "Posting…"
    private var isExtracting = true

    // MARK: - Views

    private let cancelButton = UIButton(type: .system)
    private let scrollView = UIScrollView()
    private let avatarLabel = UILabel()
    private let threadLine = UIView()
    private let chipStack = UIStackView()
    private let noteView = UITextView()
    private let notePlaceholder = UILabel()
    private let previewStack = UIStackView()
    private let statusLabel = UILabel()
    private let progressStack = UIStackView()
    private let progressLabel = UILabel()
    private let progressSpinner = UIActivityIndicatorView(style: .medium)
    private let postButton = UIButton(type: .system)
    private let bar = UIView()
    private var picker: SpacePicker?

    private static let lastSpaceDefaultsKey = "zofeed.share.lastSpaceId"
    private static let gutter: CGFloat = 16
    private static let avatarSize: CGFloat = 44

    // MARK: - Lifecycle

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Style.surface
        buildUI()
        guard let context, context.token != nil, let first = spaces.first else {
            isExtracting = false
            noteView.isEditable = false
            show("Open Pronto and sign in to a Zo Cloud with a Space you can post to, then share again.")
            return
        }
        let last = UserDefaults.standard.string(forKey: Self.lastSpaceDefaultsKey)
        selectedSpaceId = [last, context.defaultSpaceId].compactMap { $0 }
            .first(where: { id in spaces.contains { $0.id == id } }) ?? first.id
        rebuildChips()
        loadSharedItems()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if noteView.isEditable { noteView.becomeFirstResponder() }
    }

    // MARK: - Layout

    private func buildUI() {
        let header = buildHeader()
        buildBar()
        let page = buildPage()
        [header, scrollView, bar].forEach {
            $0.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview($0)
        }
        scrollView.alwaysBounceVertical = true
        scrollView.keyboardDismissMode = .interactive
        page.translatesAutoresizingMaskIntoConstraints = false
        scrollView.addSubview(page)
        // The empty page below the text is part of the field.
        let tap = UITapGestureRecognizer(target: self, action: #selector(pageTapped))
        tap.cancelsTouchesInView = false
        scrollView.addGestureRecognizer(tap)

        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            header.topAnchor.constraint(equalTo: safe.topAnchor),
            header.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            header.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            header.heightAnchor.constraint(equalToConstant: 60),

            scrollView.topAnchor.constraint(equalTo: header.bottomAnchor),
            scrollView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: bar.topAnchor),

            page.topAnchor.constraint(equalTo: scrollView.contentLayoutGuide.topAnchor, constant: 12),
            page.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor, constant: -20),
            page.leadingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.leadingAnchor, constant: Self.gutter),
            page.trailingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.trailingAnchor),
            page.widthAnchor.constraint(equalTo: scrollView.frameLayoutGuide.widthAnchor, constant: -Self.gutter),

            bar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            bar.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            bar.heightAnchor.constraint(equalToConstant: 60),
        ])
        updateState()
    }

    private func buildHeader() -> UIView {
        let header = UIView()
        cancelButton.setTitle("Cancel", for: .normal)
        cancelButton.titleLabel?.font = Style.body
        cancelButton.tintColor = Style.text
        cancelButton.addTarget(self, action: #selector(cancelTapped), for: .touchUpInside)

        let title = UILabel()
        title.text = "New post"
        title.font = Style.strong
        title.textColor = Style.text
        title.accessibilityTraits = .header

        let divider = UIView()
        divider.backgroundColor = Style.line
        [cancelButton, title, divider].forEach {
            $0.translatesAutoresizingMaskIntoConstraints = false
            header.addSubview($0)
        }
        NSLayoutConstraint.activate([
            cancelButton.leadingAnchor.constraint(equalTo: header.leadingAnchor, constant: 18),
            cancelButton.centerYAnchor.constraint(equalTo: header.centerYAnchor),
            cancelButton.heightAnchor.constraint(equalToConstant: 44),
            title.centerXAnchor.constraint(equalTo: header.centerXAnchor),
            title.centerYAnchor.constraint(equalTo: header.centerYAnchor),
            divider.leadingAnchor.constraint(equalTo: header.leadingAnchor),
            divider.trailingAnchor.constraint(equalTo: header.trailingAnchor),
            divider.bottomAnchor.constraint(equalTo: header.bottomAnchor),
            divider.heightAnchor.constraint(equalToConstant: 1),
        ])
        return header
    }

    /// Avatar and thread line on the left; destination, text and attachments beside them.
    private func buildPage() -> UIView {
        let page = UIView()

        avatarLabel.text = String((context?.me ?? context?.workspaceName ?? "").first ?? "P").uppercased()
        avatarLabel.font = .systemFont(ofSize: 20, weight: .bold)
        avatarLabel.textColor = Style.text
        avatarLabel.textAlignment = .center
        avatarLabel.backgroundColor = Style.raised
        avatarLabel.layer.cornerRadius = Self.avatarSize / 2
        avatarLabel.clipsToBounds = true
        avatarLabel.isAccessibilityElement = false
        threadLine.backgroundColor = Style.line
        threadLine.layer.cornerRadius = 1

        let strip = FadingScrollView()
        strip.showsHorizontalScrollIndicator = false
        chipStack.axis = .horizontal
        chipStack.spacing = 8
        chipStack.alignment = .center
        chipStack.translatesAutoresizingMaskIntoConstraints = false
        strip.addSubview(chipStack)

        noteView.backgroundColor = .clear
        noteView.font = Style.body
        noteView.textColor = Style.text
        noteView.tintColor = Style.link
        noteView.isScrollEnabled = false
        noteView.textContainerInset = UIEdgeInsets(top: 3, left: 0, bottom: 6, right: 0)
        noteView.textContainer.lineFragmentPadding = 0
        noteView.accessibilityLabel = "Post"
        noteView.delegate = self
        notePlaceholder.text = "What’s new?"
        notePlaceholder.font = Style.body
        notePlaceholder.textColor = Style.muted
        notePlaceholder.isAccessibilityElement = false

        statusLabel.font = Style.small
        statusLabel.textColor = Style.danger
        statusLabel.numberOfLines = 0
        statusLabel.isHidden = true
        previewStack.axis = .vertical
        previewStack.spacing = 10

        let written = UIStackView(arrangedSubviews: [noteView, statusLabel, previewStack])
        written.axis = .vertical
        written.spacing = 10

        [avatarLabel, threadLine, strip, written].forEach {
            $0.translatesAutoresizingMaskIntoConstraints = false
            page.addSubview($0)
        }
        notePlaceholder.translatesAutoresizingMaskIntoConstraints = false
        noteView.addSubview(notePlaceholder)

        NSLayoutConstraint.activate([
            avatarLabel.topAnchor.constraint(equalTo: page.topAnchor),
            avatarLabel.leadingAnchor.constraint(equalTo: page.leadingAnchor),
            avatarLabel.widthAnchor.constraint(equalToConstant: Self.avatarSize),
            avatarLabel.heightAnchor.constraint(equalToConstant: Self.avatarSize),
            threadLine.topAnchor.constraint(equalTo: avatarLabel.bottomAnchor, constant: 8),
            threadLine.centerXAnchor.constraint(equalTo: avatarLabel.centerXAnchor),
            threadLine.widthAnchor.constraint(equalToConstant: 2),
            threadLine.heightAnchor.constraint(greaterThanOrEqualToConstant: 24),
            threadLine.bottomAnchor.constraint(equalTo: page.bottomAnchor),

            strip.topAnchor.constraint(equalTo: page.topAnchor),
            strip.leadingAnchor.constraint(equalTo: avatarLabel.trailingAnchor, constant: 12),
            strip.trailingAnchor.constraint(equalTo: page.trailingAnchor),
            strip.heightAnchor.constraint(equalToConstant: 34),
            chipStack.leadingAnchor.constraint(equalTo: strip.contentLayoutGuide.leadingAnchor),
            chipStack.trailingAnchor.constraint(equalTo: strip.contentLayoutGuide.trailingAnchor, constant: -Self.gutter),
            chipStack.topAnchor.constraint(equalTo: strip.contentLayoutGuide.topAnchor),
            chipStack.bottomAnchor.constraint(equalTo: strip.contentLayoutGuide.bottomAnchor),
            chipStack.heightAnchor.constraint(equalTo: strip.frameLayoutGuide.heightAnchor),

            written.topAnchor.constraint(equalTo: strip.bottomAnchor, constant: 2),
            written.leadingAnchor.constraint(equalTo: strip.leadingAnchor),
            written.trailingAnchor.constraint(equalTo: page.trailingAnchor, constant: -Self.gutter),
            written.bottomAnchor.constraint(lessThanOrEqualTo: page.bottomAnchor),
            notePlaceholder.topAnchor.constraint(equalTo: noteView.topAnchor, constant: 3),
            notePlaceholder.leadingAnchor.constraint(equalTo: noteView.leadingAnchor),
        ])
        return page
    }

    private func buildBar() {
        progressLabel.font = Style.small
        progressLabel.textColor = Style.muted
        progressLabel.numberOfLines = 2
        progressStack.axis = .horizontal
        progressStack.spacing = 8
        progressStack.alignment = .center
        progressStack.addArrangedSubview(progressSpinner)
        progressStack.addArrangedSubview(progressLabel)

        var config = UIButton.Configuration.filled()
        config.title = "Post"
        config.cornerStyle = .capsule
        config.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 22, bottom: 0, trailing: 22)
        config.titleTextAttributesTransformer = Style.font(Style.strong)
        postButton.configuration = config
        postButton.configurationUpdateHandler = { button in
            button.configuration?.baseBackgroundColor = button.isEnabled ? Style.text : Style.raised
            button.configuration?.baseForegroundColor = button.isEnabled ? Style.surface : Style.muted
        }
        postButton.addTarget(self, action: #selector(postTapped), for: .touchUpInside)

        [progressStack, postButton].forEach {
            $0.translatesAutoresizingMaskIntoConstraints = false
            bar.addSubview($0)
        }
        NSLayoutConstraint.activate([
            progressStack.leadingAnchor.constraint(equalTo: bar.leadingAnchor, constant: Self.gutter),
            progressStack.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            progressStack.trailingAnchor.constraint(lessThanOrEqualTo: postButton.leadingAnchor, constant: -12),
            postButton.trailingAnchor.constraint(equalTo: bar.trailingAnchor, constant: -Self.gutter),
            postButton.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            postButton.heightAnchor.constraint(equalToConstant: 44),
        ])
    }

    // MARK: - Destination

    /// "Name › Space", then the other Spaces one tap away.
    private func rebuildChips() {
        chipStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        let name = UILabel()
        name.text = context?.me ?? context?.workspaceName
        name.font = Style.strong
        name.textColor = Style.text
        let arrow = UIImageView(image: Style.symbol("chevron.right", 11, .semibold))
        arrow.tintColor = Style.muted
        chipStack.addArrangedSubview(name)
        chipStack.addArrangedSubview(arrow)

        if let current = spaces.first(where: { $0.id == selectedSpaceId }) {
            let chip = chip(for: current, color: Style.link) { [weak self] in self?.togglePicker() }
            chip.configuration?.image = Style.symbol("chevron.down", 11, .semibold)?
                .withTintColor(Style.muted, renderingMode: .alwaysOriginal)
            chip.configuration?.imagePlacement = .trailing
            chip.configuration?.imagePadding = 6
            chip.accessibilityLabel = "Space: \(current.name)"
            chip.accessibilityHint = "Shows your Spaces"
            chipStack.addArrangedSubview(chip)
        }
        for space in spaces.filter({ $0.id != selectedSpaceId }).prefix(6) {
            let chip = chip(for: space, color: Style.muted) { [weak self] in self?.select(space.id) }
            chip.accessibilityLabel = "Post to \(space.name)"
            chipStack.addArrangedSubview(chip)
        }
    }

    private func chip(for space: ShareContext.Space, color: UIColor, action: @escaping () -> Void) -> UIButton {
        var config = UIButton.Configuration.filled()
        config.title = space.label
        config.cornerStyle = .capsule
        config.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 12, bottom: 0, trailing: 12)
        config.baseBackgroundColor = Style.raised
        config.baseForegroundColor = color
        config.titleLineBreakMode = .byTruncatingTail
        config.titleTextAttributesTransformer = Style.font(Style.strong)
        let button = UIButton(configuration: config, primaryAction: UIAction { _ in action() })
        button.heightAnchor.constraint(equalToConstant: 32).isActive = true
        button.widthAnchor.constraint(lessThanOrEqualToConstant: 220).isActive = true
        return button
    }

    private func select(_ id: String) {
        guard !isPosting else { return }
        if id != selectedSpaceId {
            selectedSpaceId = id
            submission = UUID().uuidString
            uploaded = [:]
            rebuildChips()
        }
        closePicker()
        updateState()
    }

    private func togglePicker() {
        guard !isPosting else { return }
        guard picker == nil else { return closePicker() }
        let picker = SpacePicker(spaces: spaces, selected: selectedSpaceId)
        picker.onSelect = { [weak self] in self?.select($0) }
        picker.onClose = { [weak self] in self?.closePicker() }
        picker.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(picker)
        NSLayoutConstraint.activate([
            picker.topAnchor.constraint(equalTo: scrollView.topAnchor, constant: 34),
            picker.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            picker.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            picker.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor, constant: -10),
        ])
        self.picker = picker
        picker.show()
        UIView.animate(withDuration: 0.12) { self.bar.alpha = 0 }
        UIAccessibility.post(notification: .screenChanged, argument: picker)
    }

    private func closePicker() {
        guard let picker else { return }
        self.picker = nil
        // First, so the keyboard stays up when the search field goes away.
        if noteView.isEditable { noteView.becomeFirstResponder() }
        picker.hide()
        UIView.animate(withDuration: 0.18) { self.bar.alpha = 1 }
    }

    // MARK: - Attachments

    private func rebuildPreviews() {
        previewStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        let photos = sharedFiles.filter { $0.thumbnail != nil }
        if !photos.isEmpty {
            previewStack.addArrangedSubview(PreviewViews.photos(photos) { [weak self] in self?.remove($0) })
        }
        if let url = sharedURL, !noteView.text.contains(url.absoluteString) {
            previewStack.addArrangedSubview(PreviewViews.link(url, title: sharedTitle) { [weak self] in
                self?.sharedURL = nil
                self?.sharedTitle = nil
                self?.contentChanged()
                self?.rebuildPreviews()
            })
        }
        for file in sharedFiles where file.thumbnail == nil {
            previewStack.addArrangedSubview(PreviewViews.file(file) { [weak self] in self?.remove(file.id) })
        }
        updateState()
    }

    private func remove(_ id: UUID) {
        guard !isPosting else { return }
        sharedFiles.removeAll { $0.id == id }
        contentChanged()
        rebuildPreviews()
    }

    private func loadSharedItems() {
        let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
        let loader = SharedItemLoader(items: items)
        Task { @MainActor [weak self] in
            // Text and links are quick, so they show while photos still load.
            let words = await loader.words()
            guard let self else { return }
            self.sharedTitle = words.title
            self.sharedURL = words.url
            if !words.text.isEmpty {
                // Keeps anything typed while loading.
                let typed = self.noteView.text ?? ""
                self.noteView.text = typed.isEmpty ? words.text : words.text + "\n" + typed
            }
            self.rebuildPreviews()

            let (files, unread) = await loader.files()
            self.sharedFiles = files
            self.isExtracting = false
            if unread > 0 {
                let which = unread == 1 ? "1 attachment" : "\(unread) attachments"
                self.show("\(which) couldn’t be read and won’t be posted. Files can be up to 50 MB each.")
            }
            self.rebuildPreviews()
        }
    }

    // MARK: - State

    private func contentChanged() {
        submission = UUID().uuidString
        updateState()
    }

    private func show(_ message: String) {
        statusLabel.text = message
        statusLabel.isHidden = false
        UIAccessibility.post(notification: .announcement, argument: message)
        updateState()
    }

    private func updateState() {
        let hasText = !noteView.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let hasContent = hasText || sharedURL != nil || !sharedFiles.isEmpty
        postButton.isEnabled = !isPosting && !isExtracting && hasContent && !selectedSpaceId.isEmpty
        cancelButton.isEnabled = job?.isDetached != true
        chipStack.isUserInteractionEnabled = !isPosting
        previewStack.isUserInteractionEnabled = !isPosting
        // Closing with a swipe would drop what's written; Cancel still does it on purpose.
        isModalInPresentation = isPosting || hasText
        notePlaceholder.isHidden = !noteView.text.isEmpty || !noteView.isEditable
        let progress = isPosting ? postingLabel : (isExtracting ? "Loading…" : nil)
        progressLabel.text = progress
        progressStack.isHidden = progress == nil
        if progress == nil { progressSpinner.stopAnimating() } else { progressSpinner.startAnimating() }
    }

    func textViewDidChange(_ textView: UITextView) {
        contentChanged()
    }

    func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
        // Not `isEditable`, which would close the keyboard while posting.
        !isPosting
    }

    // MARK: - Actions

    @objc private func pageTapped(_ tap: UITapGestureRecognizer) {
        guard noteView.isEditable, !noteView.isFirstResponder else { return }
        noteView.becomeFirstResponder()
    }

    @objc private func cancelTapped() {
        guard job?.isDetached != true else { return }
        job?.cancel()
        extensionContext?.cancelRequest(withError: NSError(domain: NSCocoaErrorDomain, code: NSUserCancelledError))
    }

    @objc private func postTapped() {
        guard postButton.isEnabled else { return }
        guard let context, let token = context.token,
              let now = ShareContext.current(), now.isSameCloud(as: context),
              now.spaces.contains(where: { $0.id == selectedSpaceId }) else {
            show("Your Zo Cloud changed. Close this and share again.")
            return
        }
        closePicker()
        let files = sharedFiles
        let space = selectedSpaceId
        let name = spaces.first(where: { $0.id == space })?.name ?? context.workspaceName
        let job = ShareJob(
            gateway: ShareGateway(context: context, token: token),
            note: PendingShare(id: submission, origin: context.origin, workspaceId: context.workspaceId,
                               spaceId: space, text: finalText(), files: files.count),
            files: files.map { ($0.name, $0.mimeType, $0.data) },
            uploaded: files.map { uploaded[$0.id] })
        UserDefaults.standard.set(space, forKey: Self.lastSpaceDefaultsKey)
        self.job = job
        isPosting = true
        statusLabel.isHidden = true

        // The rest of a small post fits in the time iOS gives a closed sheet. A large one keeps the
        // sheet until its files are in the Cloud, because iOS would cut the upload off.
        let closesNow = job.noted && job.size <= ShareJob.backgroundLimit
        job.onUploaded = { [weak self] done, total in
            DispatchQueue.main.async {
                guard let self, self.isPosting, !closesNow else { return }
                if done < total || !job.noted {
                    self.showProgress(done, total)
                } else {
                    self.close("Posting to \(name)", job)
                }
            }
        }
        job.onEnd = { [weak self] error in
            DispatchQueue.main.async {
                guard let self, self.isPosting, !job.isDetached else { return }
                guard let error else { return self.finish("Posted to \(name)", done: true) }
                for (file, id) in zip(files, job.uploaded) { self.uploaded[file.id] = id }
                self.isPosting = false
                self.show((error as? URLError)?.code == .userAuthenticationRequired
                    ? "Reopen Pronto to check your sign-in and Cloud, then share again."
                    : "Couldn’t confirm the post. Check your connection and tap Post to try again.")
            }
        }
        job.start()
        if closesNow {
            close("Posting to \(name)", job)
        } else {
            showProgress(job.uploaded.count { $0 != nil }, files.count)
        }
    }

    private func showProgress(_ done: Int, _ total: Int) {
        postingLabel = done == total ? "Posting…"
            : total == 1 ? "Uploading. Keep this open."
            : "Uploading \(done + 1) of \(total). Keep this open."
        updateState()
    }

    /// Lets go of the sheet while the job goes on.
    private func close(_ message: String, _ job: ShareJob) {
        // If it already ended, `onEnd` says how.
        guard job.detach() else { return }
        updateState()
        finish(message, done: false)
    }

    private func finalText() -> String {
        let note = noteView.text.trimmingCharacters(in: .whitespacesAndNewlines)
        let url = sharedURL?.absoluteString ?? ""
        let title = sharedTitle?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !note.isEmpty {
            return url.isEmpty || note.contains(url) ? note : "\(note)\n\n\(url)"
        }
        if url.isEmpty { return sharedFiles.isEmpty ? title : "" }
        return title.isEmpty || title == url ? url : "\(title)\n\(url)"
    }

    private func finish(_ message: String, done: Bool) {
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        UIAccessibility.post(notification: .announcement, argument: message)
        progressSpinner.stopAnimating()
        progressLabel.textColor = Style.text
        progressLabel.font = Style.strong
        progressLabel.text = done ? "\(message) ✓" : message
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in
            self?.extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
        }
    }
}
