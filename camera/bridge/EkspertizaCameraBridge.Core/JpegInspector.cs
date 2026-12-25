namespace EkspertizaCameraBridge;

public static class JpegInspector
{
    private static readonly HashSet<byte> SofMarkers = new()
    {
        0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF,
    };

    /// <summary>Returns null when the file is a JPEG within the 12 MP PoC limit, otherwise an error.</summary>
    public static string? TryGetError(string path, out int width, out int height)
    {
        width = 0;
        height = 0;
        using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        if (fs.Length < 4) return "File is too small to be a JPEG.";
        int b0 = fs.ReadByte(), b1 = fs.ReadByte();
        if (b0 != 0xFF || b1 != 0xD8) return "Missing JPEG SOI marker.";

        while (true)
        {
            int b = fs.ReadByte();
            if (b < 0) return "JPEG ended before a SOF marker.";
            if (b != 0xFF) continue;
            int marker;
            do { marker = fs.ReadByte(); } while (marker == 0xFF);
            if (marker < 0) return "JPEG ended before a marker.";
            if (marker == 0xD9) return "JPEG ended before a SOF marker.";
            if (marker == 0x01 || (marker >= 0xD0 && marker <= 0xD8)) continue;

            int hi = fs.ReadByte(), lo = fs.ReadByte();
            if (hi < 0 || lo < 0) return "Truncated JPEG segment.";
            int len = (hi << 8) | lo;
            if (len < 2) return "Invalid JPEG segment length.";
            if (SofMarkers.Contains((byte)marker))
            {
                if (len < 7) return "Invalid JPEG SOF segment.";
                int[] rest = new int[5];
                for (int i = 0; i < rest.Length; i++)
                {
                    rest[i] = fs.ReadByte();
                    if (rest[i] < 0) return "Truncated JPEG SOF segment.";
                }
                height = (rest[1] << 8) | rest[2];
                width = (rest[3] << 8) | rest[4];
                if (width <= 0 || height <= 0) return "JPEG has invalid dimensions.";
                if (width > 20000 || height > 20000) return "JPEG dimensions are too large.";
                if ((long)width * height > BridgeService.MaxPixels)
                    return $"JPEG is {width}x{height}, above the 12 MP limit.";
                return null;
            }
            long next = fs.Position + (len - 2);
            if (next > fs.Length) return "JPEG segment exceeds file length.";
            fs.Position = next;
        }
    }
}
