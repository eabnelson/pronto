import UIKit

/// The app's colours and phone composer type, so sharing looks like posting from the app.
enum Style {
    static let surface = color(0xffffff, 0x181818)
    static let raised = color(0xf1f1f1, 0x262626)
    /// A card that floats over the page.
    static let card = color(0xffffff, 0x262626)
    static let text = color(0x101010, 0xf3f5f7)
    static let muted = color(0x727272, 0x969696)
    static let line = color(0xe6e6e6, 0x282828)
    static let link = color(0x0075cf, 0x18a3fe)
    static let danger = color(0xe5484d, 0xe5484d)
    static let body = UIFont.systemFont(ofSize: 17)
    static let strong = UIFont.systemFont(ofSize: 17, weight: .semibold)
    static let detail = UIFont.systemFont(ofSize: 15)
    static let small = UIFont.systemFont(ofSize: 14)

    private static func color(_ light: UInt32, _ dark: UInt32) -> UIColor {
        UIColor { traits in
            let hex = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: CGFloat(hex >> 16 & 0xff) / 255, green: CGFloat(hex >> 8 & 0xff) / 255,
                           blue: CGFloat(hex & 0xff) / 255, alpha: 1)
        }
    }

    static func symbol(_ name: String, _ size: CGFloat, _ weight: UIImage.SymbolWeight) -> UIImage? {
        UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: size, weight: weight))
    }

    static func font(_ font: UIFont) -> UIConfigurationTextAttributesTransformer {
        UIConfigurationTextAttributesTransformer { incoming in
            var out = incoming
            out.font = font
            return out
        }
    }
}

extension ShareContext.Space {
    var label: String { emoji.flatMap { $0.isEmpty ? nil : "\($0) \(name)" } ?? name }
}

/// Fades the trailing edge, where more chips scroll in.
final class FadingScrollView: UIScrollView {
    private let fade = CAGradientLayer()

    override init(frame: CGRect) {
        super.init(frame: frame)
        fade.colors = [UIColor.black.cgColor, UIColor.black.cgColor, UIColor.clear.cgColor]
        fade.startPoint = CGPoint(x: 0, y: 0.5)
        fade.endPoint = CGPoint(x: 1, y: 0.5)
        layer.mask = fade
    }

    required init?(coder: NSCoder) { nil }

    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        fade.frame = bounds
        let solid: Double = max(0, 1 - 18 / max(Double(bounds.width), 1))
        fade.locations = [0, NSNumber(value: solid), 1]
        CATransaction.commit()
    }
}

/// A large card of Spaces over the page, with a close button on its corner.
final class SpacePicker: UIView, UITableViewDataSource, UITableViewDelegate, UITextFieldDelegate {
    var onSelect: ((String) -> Void)?
    var onClose: (() -> Void)?

    private static let rowHeight: CGFloat = 72
    private static let spacesBeforeSearch = 8

    private let spaces: [ShareContext.Space]
    private let selected: String
    private var shown: [ShareContext.Space]
    private let card = UIView()
    private let table = UITableView(frame: .zero, style: .plain)
    private let search = UITextField()

    init(spaces: [ShareContext.Space], selected: String) {
        self.spaces = spaces
        self.selected = selected
        shown = spaces
        super.init(frame: .zero)
        accessibilityViewIsModal = true
        build()
    }

    required init?(coder: NSCoder) { nil }

    private func build() {
        let outside = UITapGestureRecognizer(target: self, action: #selector(outsideTapped))
        outside.cancelsTouchesInView = false
        addGestureRecognizer(outside)

        card.backgroundColor = Style.card
        card.layer.cornerRadius = 30
        card.layer.cornerCurve = .continuous
        card.layer.borderWidth = 1
        card.layer.shadowColor = UIColor.black.cgColor
        card.layer.shadowOpacity = 0.16
        card.layer.shadowRadius = 16
        card.layer.shadowOffset = CGSize(width: 0, height: 8)

        let heading = UILabel()
        heading.text = "Spaces"
        heading.font = Style.strong
        heading.textColor = Style.muted
        heading.accessibilityTraits = .header

        table.backgroundColor = .clear
        table.rowHeight = Self.rowHeight
        table.separatorInset = UIEdgeInsets(top: 0, left: 20, bottom: 0, right: 0)
        table.separatorColor = Style.text.withAlphaComponent(0.1)
        table.tableFooterView = UIView()
        table.sectionHeaderTopPadding = 0
        table.layer.cornerRadius = 30
        table.layer.cornerCurve = .continuous
        table.layer.maskedCorners = [.layerMinXMaxYCorner, .layerMaxXMaxYCorner]
        table.dataSource = self
        table.delegate = self

        search.placeholder = "Search spaces"
        search.font = Style.body
        search.textColor = Style.text
        search.tintColor = Style.link
        search.backgroundColor = Style.text.withAlphaComponent(0.06)
        search.layer.cornerRadius = 14
        search.layer.cornerCurve = .continuous
        search.returnKeyType = .done
        search.autocorrectionType = .no
        search.clearButtonMode = .whileEditing
        let glass = UIImageView(image: Style.symbol("magnifyingglass", 15, .regular))
        glass.tintColor = Style.muted
        glass.contentMode = .center
        glass.translatesAutoresizingMaskIntoConstraints = false
        let inset = UIView()
        inset.addSubview(glass)
        NSLayoutConstraint.activate([
            inset.widthAnchor.constraint(equalToConstant: 38),
            inset.heightAnchor.constraint(equalToConstant: 42),
            glass.centerXAnchor.constraint(equalTo: inset.centerXAnchor),
            glass.centerYAnchor.constraint(equalTo: inset.centerYAnchor),
        ])
        search.leftView = inset
        search.leftViewMode = .always
        search.delegate = self
        search.addTarget(self, action: #selector(filter), for: .editingChanged)
        search.isHidden = spaces.count <= Self.spacesBeforeSearch

        var config = UIButton.Configuration.filled()
        config.image = Style.symbol("xmark", 13, .semibold)
        config.cornerStyle = .capsule
        config.baseBackgroundColor = Style.card
        config.baseForegroundColor = Style.muted
        let close = UIButton(configuration: config, primaryAction: UIAction { [weak self] _ in self?.onClose?() })
        close.accessibilityLabel = "Close Spaces"
        close.layer.shadowColor = UIColor.black.cgColor
        close.layer.shadowOpacity = 0.18
        close.layer.shadowRadius = 6
        close.layer.shadowOffset = CGSize(width: 0, height: 2)

        let top = UIStackView(arrangedSubviews: [heading, search])
        top.axis = .vertical
        top.spacing = 10
        [card, close].forEach {
            $0.translatesAutoresizingMaskIntoConstraints = false
            addSubview($0)
        }
        [top, table].forEach {
            $0.translatesAutoresizingMaskIntoConstraints = false
            card.addSubview($0)
        }
        // As tall as its Spaces, up to the room above the keyboard.
        let fits = table.heightAnchor.constraint(equalToConstant: CGFloat(spaces.count) * Self.rowHeight)
        fits.priority = .defaultLow
        NSLayoutConstraint.activate([
            card.topAnchor.constraint(equalTo: topAnchor, constant: 22),
            card.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 12),
            card.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -12),
            card.bottomAnchor.constraint(lessThanOrEqualTo: bottomAnchor),
            top.topAnchor.constraint(equalTo: card.topAnchor, constant: 18),
            top.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 20),
            top.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -20),
            search.heightAnchor.constraint(equalToConstant: 42),
            table.topAnchor.constraint(equalTo: top.bottomAnchor, constant: 6),
            table.leadingAnchor.constraint(equalTo: card.leadingAnchor),
            table.trailingAnchor.constraint(equalTo: card.trailingAnchor),
            table.bottomAnchor.constraint(equalTo: card.bottomAnchor),
            fits,
            close.centerXAnchor.constraint(equalTo: card.trailingAnchor, constant: -22),
            close.centerYAnchor.constraint(equalTo: card.topAnchor),
            close.widthAnchor.constraint(equalToConstant: 36),
            close.heightAnchor.constraint(equalToConstant: 36),
        ])
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        card.layer.borderColor = Style.text.withAlphaComponent(0.12).resolvedColor(with: traitCollection).cgColor
        table.isScrollEnabled = table.contentSize.height > table.bounds.height
    }

    func show() {
        alpha = 0
        transform = CGAffineTransform(translationX: 0, y: -8).scaledBy(x: 0.97, y: 0.97)
        UIView.animate(withDuration: 0.26, delay: 0, usingSpringWithDamping: 0.95, initialSpringVelocity: 0) {
            self.alpha = 1
            self.transform = .identity
        }
    }

    func hide() {
        isUserInteractionEnabled = false
        UIView.animate(withDuration: 0.12, delay: 0, options: .curveEaseIn) {
            self.alpha = 0
        } completion: { _ in
            self.removeFromSuperview()
        }
    }

    @objc private func outsideTapped(_ tap: UITapGestureRecognizer) {
        if !card.frame.contains(tap.location(in: self)) { onClose?() }
    }

    @objc private func filter() {
        let query = (search.text ?? "").trimmingCharacters(in: .whitespaces)
        shown = query.isEmpty ? spaces : spaces.filter { $0.name.localizedCaseInsensitiveContains(query) }
        table.reloadData()
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        if shown.count == 1 { onSelect?(shown[0].id) }
        return false
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { shown.count }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "space")
            ?? UITableViewCell(style: .subtitle, reuseIdentifier: "space")
        let space = shown[indexPath.row]
        var content = cell.defaultContentConfiguration()
        content.text = space.label
        content.textProperties.font = Style.strong
        content.textProperties.color = Style.link
        content.textProperties.numberOfLines = 1
        content.secondaryText = space.about.flatMap { $0.isEmpty ? nil : $0 }
        content.secondaryTextProperties.font = Style.detail
        content.secondaryTextProperties.color = Style.muted
        content.secondaryTextProperties.numberOfLines = 1
        content.textToSecondaryTextVerticalPadding = 4
        content.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 0, leading: 20, bottom: 0, trailing: 12)
        cell.contentConfiguration = content
        cell.backgroundColor = .clear
        cell.tintColor = Style.link
        let chosen = space.id == selected
        cell.accessoryType = chosen ? .checkmark : .none
        cell.accessibilityTraits = chosen ? [.button, .selected] : .button
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        onSelect?(shown[indexPath.row].id)
    }
}

/// What's being shared, each with a remove button.
enum PreviewViews {
    static func photos(_ files: [SharedFile], remove: @escaping (UUID) -> Void) -> UIView {
        let strip = UIScrollView()
        strip.showsHorizontalScrollIndicator = false
        let row = UIStackView()
        row.axis = .horizontal
        row.spacing = 10
        row.translatesAutoresizingMaskIntoConstraints = false
        strip.addSubview(row)
        let side: CGFloat = files.count == 1 ? 200 : 140
        for file in files {
            let photo = UIImageView(image: file.thumbnail)
            photo.contentMode = .scaleAspectFill
            photo.clipsToBounds = true
            photo.layer.cornerRadius = 14
            photo.layer.cornerCurve = .continuous
            photo.isUserInteractionEnabled = true
            photo.isAccessibilityElement = false
            photo.translatesAutoresizingMaskIntoConstraints = false
            let close = removeButton("Remove \(file.name)") { remove(file.id) }
            photo.addSubview(close)
            NSLayoutConstraint.activate([
                photo.widthAnchor.constraint(equalToConstant: side),
                photo.heightAnchor.constraint(equalToConstant: side),
                close.topAnchor.constraint(equalTo: photo.topAnchor),
                close.trailingAnchor.constraint(equalTo: photo.trailingAnchor),
            ])
            row.addArrangedSubview(photo)
        }
        NSLayoutConstraint.activate([
            strip.heightAnchor.constraint(equalToConstant: side),
            row.leadingAnchor.constraint(equalTo: strip.contentLayoutGuide.leadingAnchor),
            row.trailingAnchor.constraint(equalTo: strip.contentLayoutGuide.trailingAnchor),
            row.topAnchor.constraint(equalTo: strip.contentLayoutGuide.topAnchor),
            row.bottomAnchor.constraint(equalTo: strip.contentLayoutGuide.bottomAnchor),
        ])
        return strip
    }

    static func link(_ url: URL, title: String?, remove: @escaping () -> Void) -> UIView {
        let named = title.flatMap { $0.isEmpty || $0 == url.absoluteString ? nil : $0 }
        return card(named ?? url.absoluteString, detail: named == nil ? nil : url.host ?? url.absoluteString,
                    symbol: "link", label: "Remove link", remove: remove)
    }

    static func file(_ file: SharedFile, remove: @escaping () -> Void) -> UIView {
        card(file.name, detail: ByteCountFormatter.string(fromByteCount: Int64(file.data.count), countStyle: .file),
             symbol: file.mimeType.hasPrefix("video/") ? "video" : "doc",
             label: "Remove \(file.name)", remove: remove)
    }

    private static func card(_ title: String, detail: String?, symbol: String, label: String,
                             remove: @escaping () -> Void) -> UIView {
        let card = CardView()
        let icon = UIImageView(image: Style.symbol(symbol, 17, .regular))
        icon.tintColor = Style.muted
        icon.setContentHuggingPriority(.required, for: .horizontal)
        icon.setContentCompressionResistancePriority(.required, for: .horizontal)
        let heading = UILabel()
        heading.text = title
        heading.font = .systemFont(ofSize: 15, weight: .semibold)
        heading.textColor = Style.text
        heading.numberOfLines = 2
        let words = UIStackView(arrangedSubviews: [heading])
        words.axis = .vertical
        words.spacing = 2
        if let detail {
            let line = UILabel()
            line.text = detail
            line.font = Style.small
            line.textColor = Style.muted
            words.addArrangedSubview(line)
        }
        let row = UIStackView(arrangedSubviews: [icon, words, removeButton(label, action: remove)])
        row.alignment = .center
        row.spacing = 12
        row.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(row)
        NSLayoutConstraint.activate([
            row.topAnchor.constraint(equalTo: card.topAnchor, constant: 8),
            row.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -8),
            row.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 14),
            row.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -2),
        ])
        return card
    }

    private static func removeButton(_ label: String, action: @escaping () -> Void) -> UIButton {
        let button = UIButton(type: .custom, primaryAction: UIAction { _ in action() })
        let colors = UIImage.SymbolConfiguration(paletteColors: [.white, UIColor.black.withAlphaComponent(0.6)])
        button.setImage(Style.symbol("xmark.circle.fill", 22, .regular)?.applyingSymbolConfiguration(colors), for: .normal)
        button.accessibilityLabel = label
        button.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            button.widthAnchor.constraint(equalToConstant: 44),
            button.heightAnchor.constraint(equalToConstant: 44),
        ])
        return button
    }
}

/// A hairline card whose border follows light and dark.
private final class CardView: UIView {
    override init(frame: CGRect) {
        super.init(frame: frame)
        layer.cornerRadius = 14
        layer.cornerCurve = .continuous
        layer.borderWidth = 1
    }

    required init?(coder: NSCoder) { nil }

    override func layoutSubviews() {
        super.layoutSubviews()
        layer.borderColor = Style.line.resolvedColor(with: traitCollection).cgColor
    }
}
