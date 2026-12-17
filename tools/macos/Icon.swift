import Cocoa
let dir = URL(fileURLWithPath: CommandLine.arguments[1])
try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let pixels = size * scale
        let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
        let s = CGFloat(pixels) / 1024
        NSGraphicsContext.current!.cgContext.scaleBy(x: s, y: s)
        NSColor(red: 0.35, green: 0.88, blue: 0.77, alpha: 1).setFill()
        NSBezierPath(roundedRect: NSRect(x: 92, y: 92, width: 840, height: 840), xRadius: 193, yRadius: 193).fill()
        NSColor(red: 0.06, green: 0.16, blue: 0.18, alpha: 1).setFill()
        for (i,h) in [180, 380, 576, 350, 180].enumerated() {
            let rect = NSRect(x: CGFloat(227+i*120), y: CGFloat(512-h/2), width: 90, height: CGFloat(h))
            NSBezierPath(roundedRect: rect, xRadius: 45, yRadius: 45).fill()
        }
        NSGraphicsContext.restoreGraphicsState()
        let suffix = scale == 2 ? "@2x" : ""
        let name = "icon_\(size)x\(size)\(suffix).png"
        try bitmap.representation(using: .png, properties: [:])!.write(to: dir.appendingPathComponent(name))
    }
}
