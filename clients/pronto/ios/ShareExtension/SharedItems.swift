import ImageIO
import UIKit
import UniformTypeIdentifiers

struct SharedFile {
    let id = UUID()
    let name: String
    let mimeType: String
    let data: Data
    let thumbnail: UIImage?
}

/// Reads what another app shared. An attachment that can't be read is counted and left out, so
/// the rest can still be posted.
struct SharedItemLoader {
    struct Words {
        var title: String?
        var text = ""
        var url: URL?
    }

    private static let maxBytes = 50 * 1024 * 1024
    private let items: [NSExtensionItem]
    private let words_: [NSItemProvider]
    private let files_: [NSItemProvider]

    init(items: [NSExtensionItem]) {
        self.items = items
        let providers = items.flatMap { $0.attachments ?? [] }
        files_ = providers.filter { Self.fileType($0) != nil }
        words_ = providers.filter { Self.fileType($0) == nil }
    }

    /// What to read a provider's file as, or nil when it holds a link or text.
    private static func fileType(_ provider: NSItemProvider) -> UTType? {
        let has = { (type: UTType) in provider.hasItemConformingToTypeIdentifier(type.identifier) }
        if has(.image) { return .image }
        if has(.movie) { return .movie }
        // Files lists `public.file-url`, which is also a URL.
        if has(.fileURL) { return .fileURL }
        if has(.url) || has(.plainText) { return nil }
        return has(.data) ? .data : nil
    }

    func words() async -> Words {
        var words = Words()
        var parts: [String] = []
        let clean = { (text: String?) -> String? in
            let text = text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return text.isEmpty ? nil : text
        }
        for item in items {
            words.title = words.title ?? clean(item.attributedTitle?.string)
            if let body = clean(item.attributedContentText?.string) { parts.append(body) }
        }
        for provider in words_ {
            // `loadObject` decodes both plain and archived forms.
            if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
                let url = await Self.object(NSURL.self, from: provider) as URL?
                if words.url == nil { words.url = url }
            } else {
                let text = await Self.object(NSString.self, from: provider) as String?
                if let text = clean(text) { parts.append(text) }
            }
        }
        var seen = Set<String>()
        words.text = parts
            .filter { $0 != words.url?.absoluteString && seen.insert($0).inserted }
            .joined(separator: "\n")
        return words
    }

    /// The files in the order they were shared, and how many couldn't be read.
    func files() async -> (files: [SharedFile], unread: Int) {
        var files: [SharedFile] = []
        // One at a time: an extension has little memory for several full-size photos.
        for (index, provider) in files_.enumerated() {
            guard let type = Self.fileType(provider) else { continue }
            let file = type == .image
                ? await Self.photo(provider, index: index)
                : await Self.file(provider, type: type, index: index)
            if let file { files.append(file) }
        }
        return (files, files_.count - files.count)
    }

    private static func object<T: NSItemProviderReading>(_ type: T.Type, from provider: NSItemProvider) async -> T? {
        guard provider.canLoadObject(ofClass: type) else { return nil }
        return await withCheckedContinuation { done in
            _ = provider.loadObject(ofClass: type) { object, _ in done.resume(returning: object as? T) }
        }
    }

    private static func load(_ provider: NSItemProvider, _ type: UTType) async -> Any? {
        await withCheckedContinuation { done in
            provider.loadItem(forTypeIdentifier: type.identifier, options: nil) { raw, _ in
                done.resume(returning: raw)
            }
        }
    }

    private static func photo(_ provider: NSItemProvider, index: Int) async -> SharedFile? {
        if let raw = await load(provider, .image) {
            if let url = raw as? URL, let source = CGImageSourceCreateWithURL(url as CFURL, nil),
               let photo = photo(source, index: index) {
                return photo
            }
            let data = raw as? Data ?? (raw as? UIImage)?.jpegData(compressionQuality: 0.92)
            if let data, let source = CGImageSourceCreateWithData(data as CFData, nil),
               let photo = photo(source, index: index) {
                return photo
            }
        }
        // Some apps give a link that can't be opened from here, but still hand over the data.
        let data: Data? = await withCheckedContinuation { done in
            _ = provider.loadDataRepresentation(forTypeIdentifier: UTType.image.identifier) { data, _ in
                done.resume(returning: data)
            }
        }
        return data.flatMap { CGImageSourceCreateWithData($0 as CFData, nil) }.flatMap { photo($0, index: index) }
    }

    /// Re-encodes the pixels without EXIF or location, and keeps only a small decoded preview.
    private static func photo(_ source: CGImageSource, index: Int) -> SharedFile? {
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 2560,
        ] as CFDictionary) else { return nil }
        let photo = UIImage(cgImage: image)
        guard let data = photo.jpegData(compressionQuality: 0.9) else { return nil }
        return SharedFile(name: "photo-\(index + 1).jpg", mimeType: "image/jpeg", data: data,
                          thumbnail: preview(photo))
    }

    private static func preview(_ image: UIImage) -> UIImage? {
        let scale = 600 / max(image.size.width, image.size.height, 1)
        guard scale < 1 else { return image }
        return image.preparingThumbnail(of: CGSize(width: image.size.width * scale, height: image.size.height * scale))
    }

    private static func file(_ provider: NSItemProvider, type: UTType, index: Int) async -> SharedFile? {
        if type == .fileURL, let url = await object(NSURL.self, from: provider) as URL?, url.isFileURL,
           let file = file(at: url, type: type, index: index) {
            return file
        }
        // A file's own type opens where its URL alone may not.
        let own = provider.registeredTypeIdentifiers.compactMap { UTType($0) }
            .first { $0.conforms(to: .data) && !$0.conforms(to: .url) }
        let target = type == .fileURL ? own ?? .data : type
        return await withCheckedContinuation { done in
            // The copy is deleted when this returns, so read it here.
            _ = provider.loadFileRepresentation(forTypeIdentifier: target.identifier) { url, _ in
                done.resume(returning: url.flatMap { file(at: $0, type: type, index: index) })
            }
        }
    }

    private static func file(at url: URL, type: UTType, index: Int) -> SharedFile? {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        // Checked before reading: a long video would use up the extension's memory.
        if let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > maxBytes { return nil }
        guard let data = try? Data(contentsOf: url), !data.isEmpty, data.count <= maxBytes else { return nil }
        let movie = type == .movie
        let mime = UTType(filenameExtension: url.pathExtension.lowercased())?.preferredMIMEType
            ?? (movie ? "video/mp4" : "application/octet-stream")
        let name = url.lastPathComponent.isEmpty ? (movie ? "video-\(index + 1).mp4" : "file-\(index + 1)")
            : url.lastPathComponent
        let thumbnail = mime.hasPrefix("image/") ? UIImage(data: data).flatMap(preview) : nil
        return SharedFile(name: name, mimeType: mime, data: data, thumbnail: thumbnail)
    }
}
