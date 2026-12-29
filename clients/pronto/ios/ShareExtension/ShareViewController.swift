import Foundation
import UIKit
import ImageIO
import UniformTypeIdentifiers

/// Inline native iOS Share Extension for Zo Feed.
///
/// Presents a compact native compose sheet right over whichever app you are currently in
/// (Safari, Photos, Notes, Files, Messages, etc.) so you can pick a Space, optionally add a note,
/// and post without ever leaving the current app.
@objc(ShareViewController)
final class ShareViewController: UIViewController, UITextViewDelegate {

    private struct ExtractedFile {
        let id: UUID = UUID()
        let name: String
        let mimeType: String
        let data: Data
        let thumbnail: UIImage?
    }

    // MARK: - State

    private let context = ShareContext.current()
    private var spaces: [ShareContext.Space] { context?.spaces ?? [] }
    private var selectedSpaceId = ""
    private var submission = UUID().uuidString
    private var sharedTitle: String?
    private var sharedURL: URL?
    private var sharedFiles: [ExtractedFile] = []
    private var isPosting = false
    private var job: ShareJob?
    private var isExtracting = true

    // MARK: - UI Elements

    private let headerBar = UIView()
    private let cancelButton = UIButton(type: .system)
    private let titleLabel = UILabel()
    private let postButton = UIButton(type: .system)
    private let postSpinner = UIActivityIndicatorView(style: .medium)
    private let headerDivider = UIView()

    private let scrollView = UIScrollView()
    private let contentStack = UIStackView()

    private let spaceHeading = UILabel()
    private let spaceScroll = UIScrollView()
    private let spaceChipStack = UIStackView()

    private let noteContainer = UIView()
    private let noteView = UITextView()
    private let notePlaceholder = UILabel()

    private let previewStack = UIStackView()
    private let statusLabel = UILabel()

    private let toastView = UIVisualEffectView(effect: UIBlurEffect(style: .systemChromeMaterial))
    private let toastLabel = UILabel()

    private static let lastSpaceDefaultsKey = "zofeed.share.lastSpaceId"

    // MARK: - Lifecycle

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        preferredContentSize = CGSize(width: 0, height: 480)

        buildUI()
        guard let context, context.token != nil, let first = spaces.first else {
            showError("Open Pronto and sign in to a Zo Cloud with a Space you can post to, then share again.")
            return
        }
        spaceHeading.text = "Post to \(context.workspaceName)"
        let last = UserDefaults.standard.string(forKey: Self.lastSpaceDefaultsKey)
        selectedSpaceId = spaces.first(where: { $0.id == last })?.id ?? context.defaultSpaceId ?? first.id
        rebuildSpaceChips()
        extractSharedItems()
    }

    private func showError(_ message: String) {
        statusLabel.text = message
        statusLabel.textColor = .systemRed
        statusLabel.isHidden = false
        updatePostButtonState()
    }

    // MARK: - UI Construction

    private func buildUI() {
        // Header bar
        headerBar.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(headerBar)

        cancelButton.translatesAutoresizingMaskIntoConstraints = false
        cancelButton.setTitle("Cancel", for: .normal)
        cancelButton.titleLabel?.font = .systemFont(ofSize: 16, weight: .regular)
        cancelButton.tintColor = .secondaryLabel
        cancelButton.addTarget(self, action: #selector(cancelTapped), for: .touchUpInside)

        titleLabel.translatesAutoresizingMaskIntoConstraints = false
        titleLabel.text = "Pronto"
        titleLabel.font = .systemFont(ofSize: 17, weight: .semibold)
        titleLabel.textColor = .label
        titleLabel.textAlignment = .center

        var postConfig = UIButton.Configuration.filled()
        postConfig.title = "Post"
        postConfig.baseBackgroundColor = .label
        postConfig.baseForegroundColor = .systemBackground
        postConfig.cornerStyle = .capsule
        postConfig.contentInsets = NSDirectionalEdgeInsets(top: 7, leading: 16, bottom: 7, trailing: 16)
        postConfig.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { incoming in
            var out = incoming
            out.font = .systemFont(ofSize: 15, weight: .semibold)
            return out
        }
        postButton.configuration = postConfig
        postButton.translatesAutoresizingMaskIntoConstraints = false
        postButton.addTarget(self, action: #selector(postTapped), for: .touchUpInside)

        postSpinner.translatesAutoresizingMaskIntoConstraints = false
        postSpinner.hidesWhenStopped = true

        headerDivider.translatesAutoresizingMaskIntoConstraints = false
        headerDivider.backgroundColor = .separator

        headerBar.addSubview(cancelButton)
        headerBar.addSubview(titleLabel)
        headerBar.addSubview(postButton)
        headerBar.addSubview(postSpinner)
        headerBar.addSubview(headerDivider)

        // Scrollable body
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.alwaysBounceVertical = true
        scrollView.keyboardDismissMode = .interactive
        view.addSubview(scrollView)

        contentStack.translatesAutoresizingMaskIntoConstraints = false
        contentStack.axis = .vertical
        contentStack.spacing = 14
        contentStack.alignment = .fill
        scrollView.addSubview(contentStack)

        // Space selector
        let spaceSection = UIStackView()
        spaceSection.axis = .vertical
        spaceSection.spacing = 8

        spaceHeading.text = "Post to Space"
        spaceHeading.font = .systemFont(ofSize: 12, weight: .semibold)
        spaceHeading.textColor = .secondaryLabel
        spaceSection.addArrangedSubview(spaceHeading)

        spaceScroll.showsHorizontalScrollIndicator = false
        spaceScroll.translatesAutoresizingMaskIntoConstraints = false
        spaceScroll.heightAnchor.constraint(equalToConstant: 40).isActive = true

        spaceChipStack.translatesAutoresizingMaskIntoConstraints = false
        spaceChipStack.axis = .horizontal
        spaceChipStack.spacing = 8
        spaceChipStack.alignment = .center
        spaceScroll.addSubview(spaceChipStack)

        NSLayoutConstraint.activate([
            spaceChipStack.leadingAnchor.constraint(equalTo: spaceScroll.contentLayoutGuide.leadingAnchor),
            spaceChipStack.trailingAnchor.constraint(equalTo: spaceScroll.contentLayoutGuide.trailingAnchor),
            spaceChipStack.topAnchor.constraint(equalTo: spaceScroll.contentLayoutGuide.topAnchor),
            spaceChipStack.bottomAnchor.constraint(equalTo: spaceScroll.contentLayoutGuide.bottomAnchor),
            spaceChipStack.heightAnchor.constraint(equalTo: spaceScroll.frameLayoutGuide.heightAnchor),
        ])
        spaceSection.addArrangedSubview(spaceScroll)
        contentStack.addArrangedSubview(spaceSection)

        // Note input
        noteContainer.backgroundColor = .secondarySystemBackground
        noteContainer.layer.cornerRadius = 14
        noteContainer.translatesAutoresizingMaskIntoConstraints = false

        noteView.translatesAutoresizingMaskIntoConstraints = false
        noteView.backgroundColor = .clear
        noteView.font = .systemFont(ofSize: 16)
        noteView.textColor = .label
        noteView.textContainerInset = UIEdgeInsets(top: 12, left: 10, bottom: 12, right: 10)
        noteView.isScrollEnabled = true
        noteView.delegate = self

        notePlaceholder.translatesAutoresizingMaskIntoConstraints = false
        notePlaceholder.text = "Add a note (optional)…"
        notePlaceholder.font = .systemFont(ofSize: 16)
        notePlaceholder.textColor = .placeholderText

        noteContainer.addSubview(noteView)
        noteContainer.addSubview(notePlaceholder)

        NSLayoutConstraint.activate([
            noteContainer.heightAnchor.constraint(greaterThanOrEqualToConstant: 96),
            noteView.topAnchor.constraint(equalTo: noteContainer.topAnchor),
            noteView.leadingAnchor.constraint(equalTo: noteContainer.leadingAnchor),
            noteView.trailingAnchor.constraint(equalTo: noteContainer.trailingAnchor),
            noteView.bottomAnchor.constraint(equalTo: noteContainer.bottomAnchor),
            noteView.heightAnchor.constraint(equalToConstant: 104),
            notePlaceholder.topAnchor.constraint(equalTo: noteContainer.topAnchor, constant: 12),
            notePlaceholder.leadingAnchor.constraint(equalTo: noteContainer.leadingAnchor, constant: 15),
            notePlaceholder.trailingAnchor.constraint(lessThanOrEqualTo: noteContainer.trailingAnchor, constant: -15),
        ])
        contentStack.addArrangedSubview(noteContainer)

        // Shared item previews (photos, link card, files)
        previewStack.axis = .vertical
        previewStack.spacing = 10
        contentStack.addArrangedSubview(previewStack)

        // Error / status text
        statusLabel.font = .systemFont(ofSize: 13)
        statusLabel.textColor = .systemRed
        statusLabel.numberOfLines = 0
        statusLabel.isHidden = true
        contentStack.insertArrangedSubview(statusLabel, at: 1)

        // Confirmation toast
        toastView.translatesAutoresizingMaskIntoConstraints = false
        toastView.layer.cornerRadius = 20
        toastView.clipsToBounds = true
        toastView.alpha = 0
        toastView.isUserInteractionEnabled = false

        toastLabel.translatesAutoresizingMaskIntoConstraints = false
        toastLabel.font = .systemFont(ofSize: 15, weight: .semibold)
        toastLabel.textColor = .label
        toastView.contentView.addSubview(toastLabel)
        view.addSubview(toastView)

        NSLayoutConstraint.activate([
            headerBar.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            headerBar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            headerBar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            headerBar.heightAnchor.constraint(equalToConstant: 56),

            cancelButton.leadingAnchor.constraint(equalTo: headerBar.leadingAnchor, constant: 16),
            cancelButton.centerYAnchor.constraint(equalTo: headerBar.centerYAnchor),

            titleLabel.centerXAnchor.constraint(equalTo: headerBar.centerXAnchor),
            titleLabel.centerYAnchor.constraint(equalTo: headerBar.centerYAnchor),

            postButton.trailingAnchor.constraint(equalTo: headerBar.trailingAnchor, constant: -16),
            postButton.centerYAnchor.constraint(equalTo: headerBar.centerYAnchor),
            postButton.heightAnchor.constraint(equalToConstant: 34),

            postSpinner.centerXAnchor.constraint(equalTo: postButton.centerXAnchor),
            postSpinner.centerYAnchor.constraint(equalTo: postButton.centerYAnchor),

            headerDivider.leadingAnchor.constraint(equalTo: headerBar.leadingAnchor),
            headerDivider.trailingAnchor.constraint(equalTo: headerBar.trailingAnchor),
            headerDivider.bottomAnchor.constraint(equalTo: headerBar.bottomAnchor),
            headerDivider.heightAnchor.constraint(equalToConstant: 0.5),

            scrollView.topAnchor.constraint(equalTo: headerBar.bottomAnchor),
            scrollView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),

            contentStack.topAnchor.constraint(equalTo: scrollView.contentLayoutGuide.topAnchor, constant: 16),
            contentStack.leadingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.leadingAnchor, constant: 16),
            contentStack.trailingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.trailingAnchor, constant: -16),
            contentStack.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor, constant: -20),
            contentStack.widthAnchor.constraint(equalTo: scrollView.frameLayoutGuide.widthAnchor, constant: -32),

            toastView.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            toastView.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            toastLabel.leadingAnchor.constraint(equalTo: toastView.contentView.leadingAnchor, constant: 20),
            toastLabel.trailingAnchor.constraint(equalTo: toastView.contentView.trailingAnchor, constant: -20),
            toastLabel.topAnchor.constraint(equalTo: toastView.contentView.topAnchor, constant: 14),
            toastLabel.bottomAnchor.constraint(equalTo: toastView.contentView.bottomAnchor, constant: -14),
        ])

        updatePostButtonState()
    }

    private func rebuildSpaceChips() {
        for sub in spaceChipStack.arrangedSubviews {
            spaceChipStack.removeArrangedSubview(sub)
            sub.removeFromSuperview()
        }
        for (idx, space) in spaces.enumerated() {
            let selected = space.id == selectedSpaceId
            let prefix = space.emoji.flatMap { $0.isEmpty ? nil : "\($0) " } ?? ""
            let suffix = selected ? " ✓" : ""
            var cfg = UIButton.Configuration.filled()
            cfg.title = "\(prefix)\(space.name)\(suffix)"
            cfg.cornerStyle = .capsule
            cfg.contentInsets = NSDirectionalEdgeInsets(top: 8, leading: 13, bottom: 8, trailing: 13)
            cfg.baseBackgroundColor = selected ? UIColor.systemBlue.withAlphaComponent(0.14) : .secondarySystemBackground
            cfg.baseForegroundColor = selected ? .systemBlue : .label
            cfg.background.strokeColor = selected ? .systemBlue : .clear
            cfg.background.strokeWidth = selected ? 1.5 : 0
            cfg.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { incoming in
                var out = incoming
                out.font = .systemFont(ofSize: 14, weight: .semibold)
                return out
            }
            let button = UIButton(configuration: cfg)
            button.tag = idx
            button.addTarget(self, action: #selector(spaceChipTapped(_:)), for: .touchUpInside)
            spaceChipStack.addArrangedSubview(button)
        }
    }

    private func rebuildPreviews() {
        for sub in previewStack.arrangedSubviews {
            previewStack.removeArrangedSubview(sub)
            sub.removeFromSuperview()
        }

        // 1. Photo thumbnail strip
        let imageFiles = sharedFiles.filter { $0.thumbnail != nil }
        if !imageFiles.isEmpty {
            let strip = UIScrollView()
            strip.showsHorizontalScrollIndicator = false
            strip.translatesAutoresizingMaskIntoConstraints = false
            strip.heightAnchor.constraint(equalToConstant: 88).isActive = true

            let row = UIStackView()
            row.translatesAutoresizingMaskIntoConstraints = false
            row.axis = .horizontal
            row.spacing = 10
            strip.addSubview(row)

            NSLayoutConstraint.activate([
                row.leadingAnchor.constraint(equalTo: strip.contentLayoutGuide.leadingAnchor),
                row.trailingAnchor.constraint(equalTo: strip.contentLayoutGuide.trailingAnchor),
                row.topAnchor.constraint(equalTo: strip.contentLayoutGuide.topAnchor),
                row.bottomAnchor.constraint(equalTo: strip.contentLayoutGuide.bottomAnchor),
                row.heightAnchor.constraint(equalTo: strip.frameLayoutGuide.heightAnchor),
            ])

            for file in imageFiles {
                let thumb = UIImageView(image: file.thumbnail)
                thumb.contentMode = .scaleAspectFill
                thumb.clipsToBounds = true
                thumb.layer.cornerRadius = 12
                thumb.translatesAutoresizingMaskIntoConstraints = false
                thumb.widthAnchor.constraint(equalToConstant: 88).isActive = true
                thumb.heightAnchor.constraint(equalToConstant: 88).isActive = true
                row.addArrangedSubview(thumb)
            }
            previewStack.addArrangedSubview(strip)
        }

        // 2. Link preview card
        if let url = sharedURL {
            let card = UIView()
            card.backgroundColor = .secondarySystemBackground
            card.layer.cornerRadius = 14
            card.layer.borderWidth = 0.5
            card.layer.borderColor = UIColor.separator.cgColor

            let stack = UIStackView()
            stack.translatesAutoresizingMaskIntoConstraints = false
            stack.axis = .vertical
            stack.spacing = 3

            if let title = sharedTitle, !title.isEmpty, title != url.absoluteString {
                let heading = UILabel()
                heading.text = title
                heading.font = .systemFont(ofSize: 14, weight: .semibold)
                heading.textColor = .label
                heading.numberOfLines = 2
                stack.addArrangedSubview(heading)
            }
            let urlLabel = UILabel()
            urlLabel.text = url.absoluteString
            urlLabel.font = .systemFont(ofSize: 13)
            urlLabel.textColor = .systemBlue
            urlLabel.numberOfLines = 2
            urlLabel.lineBreakMode = .byTruncatingTail
            stack.addArrangedSubview(urlLabel)

            card.addSubview(stack)
            NSLayoutConstraint.activate([
                stack.topAnchor.constraint(equalTo: card.topAnchor, constant: 12),
                stack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 14),
                stack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -14),
                stack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -12),
            ])
            previewStack.addArrangedSubview(card)
        }

        // 3. Non-image files / videos
        let otherFiles = sharedFiles.filter { $0.thumbnail == nil }
        for file in otherFiles {
            let chip = UIView()
            chip.backgroundColor = .secondarySystemBackground
            chip.layer.cornerRadius = 12

            let label = UILabel()
            label.translatesAutoresizingMaskIntoConstraints = false
            label.text = "\(file.name) · \(Self.formatBytes(file.data.count))"
            label.font = .systemFont(ofSize: 13, weight: .medium)
            label.textColor = .label
            label.lineBreakMode = .byTruncatingMiddle

            chip.addSubview(label)
            NSLayoutConstraint.activate([
                label.topAnchor.constraint(equalTo: chip.topAnchor, constant: 10),
                label.leadingAnchor.constraint(equalTo: chip.leadingAnchor, constant: 12),
                label.trailingAnchor.constraint(equalTo: chip.trailingAnchor, constant: -12),
                label.bottomAnchor.constraint(equalTo: chip.bottomAnchor, constant: -10),
            ])
            previewStack.addArrangedSubview(chip)
        }

        updatePostButtonState()
    }

    private func updatePostButtonState() {
        let hasText = !noteView.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let hasContent = hasText || sharedURL != nil || !sharedFiles.isEmpty
        let enabled = !isPosting && !isExtracting && hasContent && !selectedSpaceId.isEmpty
        spaceChipStack.isUserInteractionEnabled = !isPosting
        noteView.isEditable = !isPosting
        cancelButton.isEnabled = job?.isDetached != true
        isModalInPresentation = isPosting
        postButton.isEnabled = enabled
        postButton.alpha = isPosting ? 0.0 : (enabled ? 1.0 : 0.45)
        if isPosting {
            postSpinner.startAnimating()
        } else {
            postSpinner.stopAnimating()
        }
        notePlaceholder.isHidden = !noteView.text.isEmpty
    }

    func textViewDidChange(_ textView: UITextView) {
        submission = UUID().uuidString
        updatePostButtonState()
    }

    // MARK: - Actions

    @objc private func spaceChipTapped(_ sender: UIButton) {
        guard sender.tag >= 0, sender.tag < spaces.count else { return }
        selectedSpaceId = spaces[sender.tag].id
        submission = UUID().uuidString
        rebuildSpaceChips()
    }

    @objc private func cancelTapped() {
        guard job?.isDetached != true else { return }
        job?.cancel()
        extensionContext?.cancelRequest(withError: NSError(domain: NSCocoaErrorDomain, code: NSUserCancelledError))
    }

    @objc private func postTapped() {
        guard postButton.isEnabled, let context, let token = context.token,
              ShareContext.current() == context else {
            showError("Your Zo Cloud changed. Close this sheet and share again.")
            return
        }
        let space = selectedSpaceId
        let spaceName = spaces.first(where: { $0.id == space })?.name ?? context.workspaceName
        let job = ShareJob(
            gateway: ShareGateway(context: context, token: token),
            note: PendingShare(id: submission, origin: context.origin, workspaceId: context.workspaceId,
                               spaceId: space, text: composeFinalText(), files: sharedFiles.count),
            files: sharedFiles.map { ($0.name, $0.mimeType, $0.data) })
        UserDefaults.standard.set(space, forKey: Self.lastSpaceDefaultsKey)
        isPosting = true
        statusLabel.isHidden = true
        updatePostButtonState()
        noteView.resignFirstResponder()

        // The rest of a small post fits in the time iOS gives a closed sheet. A large one keeps the
        // sheet until its files are in the Cloud, because iOS would cut the upload off.
        let closesNow = job.noted && job.size <= ShareJob.backgroundLimit
        self.job = job
        job.onUploaded = { [weak self] done, total in
            DispatchQueue.main.async {
                guard let self, self.isPosting, !closesNow else { return }
                if done < total || !job.noted {
                    self.showProgress(done, total)
                } else {
                    self.close("Posting to \(spaceName)", job)
                }
            }
        }
        job.onEnd = { [weak self] error in
            DispatchQueue.main.async {
                guard let self, self.isPosting, !job.isDetached else { return }
                guard let error else { return self.finishWithConfirmation("Posted to \(spaceName) ✓") }
                self.isPosting = false
                self.updatePostButtonState()
                self.showError((error as? URLError)?.code == .userAuthenticationRequired
                    ? "Reopen Pronto to check your sign-in and Cloud, then share again."
                    : "Couldn't confirm the post. Check your connection and tap Post to retry.")
            }
        }
        job.start()
        if closesNow {
            close("Posting to \(spaceName)", job)
        } else {
            showProgress(0, sharedFiles.count)
        }
    }

    private func showProgress(_ done: Int, _ total: Int) {
        statusLabel.text = total > 1
            ? "Uploading \(min(done + 1, total)) of \(total). Keep this sheet open."
            : "Uploading. Keep this sheet open."
        statusLabel.textColor = .secondaryLabel
        statusLabel.isHidden = false
    }

    private func close(_ message: String, _ job: ShareJob) {
        guard job.detach() else { return }
        cancelButton.isEnabled = false
        finishWithConfirmation(message)
    }

    private func composeFinalText() -> String {
        let note = noteView.text.trimmingCharacters(in: .whitespacesAndNewlines)
        let urlStr = sharedURL?.absoluteString.trimmingCharacters(in: .whitespacesAndNewlines)
        let title = sharedTitle?.trimmingCharacters(in: .whitespacesAndNewlines)

        switch (note.isEmpty ? nil : note, title?.isEmpty == true ? nil : title, urlStr?.isEmpty == true ? nil : urlStr) {
        case let (n?, _, u?) where n.contains(u):
            return n
        case let (n?, _, u?):
            return "\(n)\n\n\(u)"
        case let (n?, _, nil):
            return n
        case let (nil, t?, u?) where t != u:
            return "\(t)\n\(u)"
        case let (nil, _, u?):
            return u
        case let (nil, t?, nil):
            return t
        case (nil, nil, nil):
            return ""
        }
    }

    private func finishWithConfirmation(_ message: String) {
        toastLabel.text = message
        UIView.animate(withDuration: 0.18) {
            self.toastView.alpha = 1
        } completion: { [weak self] _ in
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) { [weak self] in
                self?.extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
            }
        }
    }

    // MARK: - Shared Item Extraction

    private func extractSharedItems() {
        let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
        let group = DispatchGroup()
        let lock = NSLock()

        var foundTitle: String?
        var textParts: [String] = []
        var foundURL: URL?
        var foundFiles: [ExtractedFile] = []
        var expectedFiles = 0

        for item in items {
            if foundTitle == nil,
               let t = item.attributedTitle?.string.trimmingCharacters(in: .whitespacesAndNewlines),
               !t.isEmpty {
                foundTitle = t
            }
            if let body = item.attributedContentText?.string.trimmingCharacters(in: .whitespacesAndNewlines),
               !body.isEmpty {
                textParts.append(body)
            }
            for (idx, provider) in (item.attachments ?? []).enumerated() {
                if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
                    expectedFiles += 1
                    group.enter()
                    loadImage(from: provider, index: idx) { extracted in
                        if let extracted {
                            lock.lock()
                            foundFiles.append(extracted)
                            lock.unlock()
                        }
                        group.leave()
                    }
                } else if provider.hasItemConformingToTypeIdentifier(UTType.movie.identifier) {
                    group.enter()
                    expectedFiles += 1
                    loadFile(from: provider, type: .movie, defaultName: "video-\(idx + 1).mp4", defaultMime: "video/mp4") { extracted in
                        if let extracted {
                            lock.lock()
                            foundFiles.append(extracted)
                            lock.unlock()
                        }
                        group.leave()
                    }
                } else if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
                    group.enter()
                    provider.loadItem(forTypeIdentifier: UTType.url.identifier, options: nil) { raw, _ in
                        let parsed = (raw as? URL) ?? (raw as? String).flatMap(URL.init(string:))
                        if let parsed {
                            if parsed.isFileURL {
                                if let data = try? Data(contentsOf: parsed, options: .mappedIfSafe), !data.isEmpty, data.count <= 50 * 1024 * 1024 {
                                    let name = parsed.lastPathComponent.isEmpty ? "file-\(idx + 1)" : parsed.lastPathComponent
                                    let mime = Self.mimeType(forExtension: parsed.pathExtension)
                                    let thumb = mime.hasPrefix("image/") ? UIImage(data: data) : nil
                                    lock.lock()
                                    foundFiles.append(ExtractedFile(name: name, mimeType: mime, data: data, thumbnail: thumb))
                                    lock.unlock()
                                }
                            } else {
                                lock.lock()
                                if foundURL == nil { foundURL = parsed }
                                lock.unlock()
                            }
                        }
                        group.leave()
                    }
                } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
                    group.enter()
                    provider.loadItem(forTypeIdentifier: UTType.plainText.identifier, options: nil) { raw, _ in
                        if let str = raw as? String {
                            let clean = str.trimmingCharacters(in: .whitespacesAndNewlines)
                            if !clean.isEmpty {
                                lock.lock()
                                textParts.append(clean)
                                lock.unlock()
                            }
                        }
                        group.leave()
                    }
                } else if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
                    group.enter()
                    expectedFiles += 1
                    loadFile(from: provider, type: .fileURL, defaultName: "attachment-\(idx + 1)", defaultMime: "application/octet-stream") { extracted in
                        if let extracted {
                            lock.lock()
                            foundFiles.append(extracted)
                            lock.unlock()
                        }
                        group.leave()
                    }
                } else if provider.hasItemConformingToTypeIdentifier(UTType.data.identifier) {
                    group.enter()
                    expectedFiles += 1
                    loadFile(from: provider, type: .data, defaultName: "attachment-\(idx + 1)", defaultMime: "application/octet-stream") { extracted in
                        if let extracted {
                            lock.lock()
                            foundFiles.append(extracted)
                            lock.unlock()
                        }
                        group.leave()
                    }
                }
            }
        }

        group.notify(queue: .main) { [weak self] in
            guard let self else { return }
            guard foundFiles.count >= expectedFiles else {
                self.showError("An attachment couldn’t be read. Choose files up to 50 MB each and share again.")
                return
            }
            self.isExtracting = false
            self.sharedTitle = foundTitle
            self.sharedURL = foundURL
            self.sharedFiles = foundFiles

            var uniqueText: [String] = []
            for part in textParts where !uniqueText.contains(part) {
                if let urlStr = foundURL?.absoluteString, part == urlStr {
                    continue
                }
                uniqueText.append(part)
            }
            if !uniqueText.isEmpty {
                self.noteView.text = uniqueText.joined(separator: "\n")
            }
            self.rebuildPreviews()
        }
    }

    private func loadImage(from provider: NSItemProvider, index: Int, completion: @escaping @Sendable (ExtractedFile?) -> Void) {
        provider.loadItem(forTypeIdentifier: UTType.image.identifier, options: nil) { raw, _ in
            let input: Data?
            if let url = raw as? URL {
                input = try? Data(contentsOf: url, options: .mappedIfSafe)
            } else {
                input = raw as? Data ?? (raw as? UIImage)?.jpegData(compressionQuality: 0.92)
            }
            guard let input, let source = CGImageSourceCreateWithData(input as CFData, nil),
                  let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceCreateThumbnailWithTransform: true,
                    kCGImageSourceThumbnailMaxPixelSize: 2560
                  ] as CFDictionary) else { completion(nil); return }
            // Re-encode pixels without EXIF/GPS. Keep only a small decoded preview in memory.
            let photo = UIImage(cgImage: image)
            guard let data = photo.jpegData(compressionQuality: 0.9) else { completion(nil); return }
            let thumbnail = photo.preparingThumbnail(of: CGSize(width: 200, height: 200))
            completion(ExtractedFile(name: "photo-\(index + 1).jpg", mimeType: "image/jpeg",
                                     data: data, thumbnail: thumbnail))
        }
    }

    private func loadFile(
        from provider: NSItemProvider,
        type: UTType,
        defaultName: String,
        defaultMime: String,
        completion: @escaping @Sendable (ExtractedFile?) -> Void
    ) {
        provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { tempURL, _ in
            guard let tempURL,
                  let data = try? Data(contentsOf: tempURL, options: .mappedIfSafe),
                  !data.isEmpty,
                  data.count <= 50 * 1024 * 1024 else {
                completion(nil)
                return
            }
            let name = tempURL.lastPathComponent.isEmpty ? defaultName : tempURL.lastPathComponent
            let mime = Self.mimeType(forExtension: tempURL.pathExtension, fallback: defaultMime)
            let thumb = mime.hasPrefix("image/") ? UIImage(data: data) : nil
            completion(ExtractedFile(name: name, mimeType: mime, data: data, thumbnail: thumb))
        }
    }

    private static func mimeType(forExtension ext: String, fallback: String = "application/octet-stream") -> String {
        let lower = ext.lowercased()
        if !lower.isEmpty, let ut = UTType(filenameExtension: lower), let mime = ut.preferredMIMEType {
            return mime
        }
        return fallback
    }

    private static func formatBytes(_ count: Int) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(count), countStyle: .file)
    }
}
