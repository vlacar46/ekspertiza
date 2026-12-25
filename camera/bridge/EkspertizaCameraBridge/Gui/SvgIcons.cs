using System.Drawing.Drawing2D;
using System.Globalization;
using System.Text.RegularExpressions;

namespace EkspertizaCameraBridge.Gui;

/// <summary>
/// Lucide line icons used by Ekspertiza Camera 1.0.0 (exact path data from EkspertizaIcons.kt / index.html).
/// A tiny SVG path renderer keeps the Fluent UI dependency-free and crisp at any DPI.
/// </summary>
internal static class SvgIcons
{
    private const float StrokeWidth = 1.8f;

    private static readonly Dictionary<string, string[]> Paths = BuildPaths();
    private static readonly Dictionary<string, GraphicsPath> Cache = new();

    public static void Draw(Graphics g, string name, RectangleF rect, Color color, float strokeScale = 1f)
    {
        if (!Paths.TryGetValue(name, out var raw))
        {
            if (!Paths.TryGetValue("circle-alert", out raw)) return;
        }
        if (!Cache.TryGetValue(name, out var path))
        {
            path = new GraphicsPath();
            foreach (var d in raw)
            {
                using var sub = SvgPathParser.Parse(d);
                if (sub.PointCount > 0) path.AddPath(sub, false);
            }
            Cache[name] = path;
        }
        var state = g.Save();
        try
        {
            g.TranslateTransform(rect.X, rect.Y);
            g.ScaleTransform(rect.Width / 24f, rect.Height / 24f);
            using var pen = new Pen(color, StrokeWidth * strokeScale)
            {
                StartCap = LineCap.Round,
                EndCap = LineCap.Round,
                LineJoin = LineJoin.Round,
            };
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.DrawPath(pen, path);
        }
        finally { g.Restore(state); }
    }

    private static string Circle(float cx, float cy, float r) =>
        $"M{cx - r} {cy}a{r} {r} 0 1 0 {2 * r} 0a{r} {r} 0 1 0 {-2 * r} 0Z";

    private static string RoundRect(float x, float y, float w, float h, float r) =>
        $"M{x + r} {y}H{x + w - r}A{r} {r} 0 0 1 {x + w} {y + r}V{y + h - r}A{r} {r} 0 0 1 {x + w - r} {y + h}H{x + r}A{r} {r} 0 0 1 {x} {y + h - r}V{y + r}A{r} {r} 0 0 1 {x + r} {y}Z";

    private static Dictionary<string, string[]> BuildPaths() => new(StringComparer.Ordinal)
    {
        ["camera"] = new[]
        {
            "M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z",
            Circle(12, 13, 3),
        },
        ["qr-code"] = new[]
        {
            RoundRect(3, 3, 5, 5, 1), RoundRect(16, 3, 5, 5, 1), RoundRect(3, 16, 5, 5, 1),
            "M21 16h-3a2 2 0 0 0-2 2v3", "M21 21v.01", "M12 7v3a2 2 0 0 1-2 2H7",
            "M3 12h.01", "M12 3h.01", "M12 16v.01", "M16 12h1", "M21 12v.01", "M12 21v-1",
        },
        ["refresh-cw"] = new[]
        {
            "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8",
            "M21 3v5h-5",
            "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16",
            "M8 16H3v5",
        },
        ["wifi"] = new[]
        {
            "M12 20h.01", "M2 8.82a15 15 0 0 1 20 0", "M5 12.859a10 10 0 0 1 14 0", "M8.5 16.429a5 5 0 0 1 7 0",
        },
        ["wifi-off"] = new[]
        {
            "M12 20h.01", "M8.5 16.429a5 5 0 0 1 7 0", "M5 12.859a10 10 0 0 1 5.17-2.69",
            "M19 12.859a10 10 0 0 0-2.007-1.523", "M2 8.82a15 15 0 0 1 4.177-2.643",
            "M22 8.82a15 15 0 0 0-11.288-3.764", "m2 2 20 20",
        },
        ["sun"] = new[]
        {
            Circle(12, 12, 4), "M12 2v2", "M12 20v2", "m4.93 4.93 1.41 1.41",
            "m17.66 17.66 1.41 1.41", "M2 12h2", "M20 12h2", "m6.34 17.66-1.41 1.41", "m19.07 4.93-1.41 1.41",
        },
        ["moon"] = new[]
        {
            "M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401",
        },
        ["circle-alert"] = new[] { Circle(12, 12, 10), "M12 8v4", "M12 16h.01" },
        ["circle-check"] = new[] { Circle(12, 12, 10), "m16 9-5.5 5.5L8 12" },
        ["inbox"] = new[]
        {
            "M22 12h-6l-2 3h-4l-2-3H2",
            "M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11",
        },
        ["monitor"] = new[] { RoundRect(2, 3, 20, 14, 2), "M8 21h8", "M12 17v4" },
        ["photo"] = new[]
        {
            RoundRect(3, 3, 18, 18, 2), Circle(9, 9, 2), "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21",
        },
        ["upload"] = new[] { "M12 3v12", "m17 8-5-5-5 5", "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" },
        ["wait"] = new[]
        {
            "M5 22h14", "M5 2h14",
            "M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22",
            "M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2",
        },
        ["check"] = new[] { "M20 6 9 17l-5-5" },
        ["x"] = new[] { "M18 6 6 18", "m6 6 12 12" },
        ["gear"] = new[]
        {
            "M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915",
            Circle(12, 12, 3),
        },
        ["trash"] = new[]
        {
            "M10 11v6", "M14 11v6", "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6", "M3 6h18",
            "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2",
        },
        ["back"] = new[] { "m12 19-7-7 7-7", "M19 12H5" },
        ["add"] = new[] { "M5 12h14", "M12 5v14" },
        ["lock"] = new[] { RoundRect(3, 11, 18, 11, 2), "M7 11V7a5 5 0 0 1 10 0v4" },
        ["chevron-right"] = new[] { "m9 18 6-6-6-6" },
        ["zap"] = new[]
        {
            "M15.914 4a1.5 1.5 0 0 0-2.474-1.561l-9 9A1.5 1.5 0 0 0 5.5 14h4.002a.5.5 0 0 1 .471.666L8.086 20a1.5 1.5 0 0 0 2.475 1.56l9-9A1.5 1.5 0 0 0 18.5 10h-3.997a.5.5 0 0 1-.472-.667z",
        },
        ["zap-off"] = new[]
        {
            "M10.768 5.111 13.44 2.44a1.5 1.5 0 0 1 2.474 1.561l-1.633 4.625",
            "m18.889 13.232.672-.672A1.5 1.5 0 0 0 18.5 10h-2.844",
            "m2 2 20 20",
            "m7.94 7.94-3.5 3.499A1.5 1.5 0 0 0 5.5 14h4.002a.5.5 0 0 1 .471.666L8.086 20a1.5 1.5 0 0 0 2.475 1.56l5.5-5.5",
        },
        ["copy"] = new[]
        {
            RoundRect(8, 8, 14, 14, 2),
            "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2",
        },
        ["folder"] = new[]
        {
            "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
        },
        ["smartphone"] = new[]
        {
            RoundRect(5, 2, 14, 20, 2), "M12 18h.01",
        },
        ["shield"] = new[]
        {
            "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
            "m9 12 2 2 4-4",
        },
        ["clock"] = new[]
        {
            Circle(12, 12, 10), "M12 6v6l4 2",
        },
    };
}

internal static class SvgPathParser
{
    private static readonly Regex TokenRegex = new(@"[MmZzLlHhVvCcSsQqTtAa]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?", RegexOptions.Compiled);

    private sealed class Token
    {
        public char Cmd;
        public bool IsNumber;
        public float Num;
    }

    public static GraphicsPath Parse(string d)
    {
        var tokens = new List<Token>();
        int idx = 0;
        var matches = TokenRegex.Matches(d ?? "");
        // Regex Matches can silently skip invalid chars; validate whitespace/comma only in between.
        foreach (Match m in matches)
        {
            if (m.Index > idx)
            {
                string gap = d![idx..m.Index];
                if (gap.Any(ch => !char.IsWhiteSpace(ch) && ch != ','))
                    throw new FormatException("Invalid SVG path near: " + gap);
            }
            idx = m.Index + m.Length;
            string s = m.Value;
            if (char.IsLetter(s[0])) tokens.Add(new Token { Cmd = s[0], IsNumber = false });
            else tokens.Add(new Token { IsNumber = true, Num = float.Parse(s, CultureInfo.InvariantCulture) });
        }
        if (idx < d!.Length)
        {
            string gap = d[idx..];
            if (gap.Any(ch => !char.IsWhiteSpace(ch) && ch != ',')) throw new FormatException("Invalid SVG path tail: " + gap);
        }

        var path = new GraphicsPath();
        int ti = 0;
        char cmd = '\0';
        float cx = 0, cy = 0, sx = 0, sy = 0;
        char prevCmd = '\0';
        float lastCubicX = 0, lastCubicY = 0, lastQuadX = 0, lastQuadY = 0;

        float NextNum()
        {
            if (ti >= tokens.Count || !tokens[ti].IsNumber) throw new FormatException("SVG number expected");
            return tokens[ti++].Num;
        }
        bool HasNum() => ti < tokens.Count && tokens[ti].IsNumber;

        void AddLine(float x, float y) { path.AddLine(cx, cy, x, y); cx = x; cy = y; }

        while (ti < tokens.Count)
        {
            if (!tokens[ti].IsNumber)
            {
                cmd = tokens[ti++].Cmd;
            }
            else if (cmd == '\0') throw new FormatException("SVG command expected");
            if (cmd == 'Z' || cmd == 'z')
            {
                path.CloseFigure();
                cx = sx; cy = sy;
                prevCmd = cmd;
                cmd = '\0';
                continue;
            }
            bool rel = char.IsLower(cmd);
            char c = char.ToUpperInvariant(cmd);

            do
            {
                if (c == 'M')
                {
                    float x = NextNum(), y = NextNum();
                    if (rel) { x += cx; y += cy; }
                    cx = x; cy = y; sx = x; sy = y;
                    path.StartFigure();
                    c = 'L';
                    prevCmd = 'M';

                    continue;
                }
                if (c == 'L')
                {
                    float x = NextNum(), y = NextNum();
                    if (rel) { x += cx; y += cy; }
                    AddLine(x, y); prevCmd = 'L';
                }
                else if (c == 'H')
                {
                    float x = NextNum(); if (rel) x += cx;
                    AddLine(x, cy); prevCmd = 'H';
                }
                else if (c == 'V')
                {
                    float y = NextNum(); if (rel) y += cy;
                    AddLine(cx, y); prevCmd = 'V';
                }
                else if (c == 'C')
                {
                    float x1 = NextNum(), y1 = NextNum(), x2 = NextNum(), y2 = NextNum(), x = NextNum(), y = NextNum();
                    if (rel) { x1 += cx; y1 += cy; x2 += cx; y2 += cy; x += cx; y += cy; }
                    path.AddBezier(cx, cy, x1, y1, x2, y2, x, y);
                    lastCubicX = x2; lastCubicY = y2; cx = x; cy = y; prevCmd = 'C';
                }
                else if (c == 'S')
                {
                    float x2 = NextNum(), y2 = NextNum(), x = NextNum(), y = NextNum();
                    if (rel) { x2 += cx; y2 += cy; x += cx; y += cy; }
                    float x1, y1;
                    if (prevCmd is 'C' or 'S') { x1 = 2 * cx - lastCubicX; y1 = 2 * cy - lastCubicY; }
                    else { x1 = cx; y1 = cy; }
                    path.AddBezier(cx, cy, x1, y1, x2, y2, x, y);
                    lastCubicX = x2; lastCubicY = y2; cx = x; cy = y; prevCmd = 'S';
                }
                else if (c == 'Q')
                {
                    float x1 = NextNum(), y1 = NextNum(), x = NextNum(), y = NextNum();
                    if (rel) { x1 += cx; y1 += cy; x += cx; y += cy; }
                    AddQuadratic(path, cx, cy, x1, y1, x, y);
                    lastQuadX = x1; lastQuadY = y1; cx = x; cy = y; prevCmd = 'Q';
                }
                else if (c == 'T')
                {
                    float x = NextNum(), y = NextNum();
                    if (rel) { x += cx; y += cy; }
                    float x1, y1;
                    if (prevCmd is 'Q' or 'T') { x1 = 2 * cx - lastQuadX; y1 = 2 * cy - lastQuadY; }
                    else { x1 = cx; y1 = cy; }
                    AddQuadratic(path, cx, cy, x1, y1, x, y);
                    lastQuadX = x1; lastQuadY = y1; cx = x; cy = y; prevCmd = 'T';
                }
                else if (c == 'A')
                {
                    float rx = NextNum(), ry = NextNum(), rot = NextNum(), large = NextNum(), sweep = NextNum(), x = NextNum(), y = NextNum();
                    if (rel) { x += cx; y += cy; }
                    AddArc(path, cx, cy, rx, ry, rot, large != 0, sweep != 0, x, y);
                    cx = x; cy = y; prevCmd = 'A';
                }
                else throw new FormatException("Unsupported SVG command: " + cmd);

            } while (HasNum());
            if (cmd is not ('M' or 'm')) cmd = '\0';
            else cmd = 'L';
        }
        return path;
    }

    private static void AddQuadratic(GraphicsPath path, float x0, float y0, float x1, float y1, float x2, float y2)
    {
        float c1x = x0 + 2f / 3f * (x1 - x0), c1y = y0 + 2f / 3f * (y1 - y0);
        float c2x = x2 + 2f / 3f * (x1 - x2), c2y = y2 + 2f / 3f * (y1 - y2);
        path.AddBezier(x0, y0, c1x, c1y, c2x, c2y, x2, y2);
    }

    private static void AddArc(GraphicsPath path, float x1, float y1, float rx, float ry, float phiDeg, bool largeArc, bool sweep, float x2, float y2)
    {
        if (Math.Abs(x1 - x2) < 0.0001f && Math.Abs(y1 - y2) < 0.0001f) return;
        if (rx <= 0 || ry <= 0)
        {
            path.AddLine(x1, y1, x2, y2);
            return;
        }
        double phi = phiDeg * Math.PI / 180.0;
        double cosp = Math.Cos(phi), sinp = Math.Sin(phi);
        double dx = (x1 - x2) / 2.0, dy = (y1 - y2) / 2.0;
        double x1p = cosp * dx + sinp * dy;
        double y1p = -sinp * dx + cosp * dy;
        rx = Math.Abs(rx); ry = Math.Abs(ry);
        double rx2 = rx * rx, ry2 = ry * ry;
        double lambda = (x1p * x1p) / rx2 + (y1p * y1p) / ry2;
        if (lambda > 1)
        {
            double s = Math.Sqrt(lambda);
            rx *= (float)s; ry *= (float)s; rx2 = rx * rx; ry2 = ry * ry;
        }
        double num = rx2 * ry2 - rx2 * y1p * y1p - ry2 * x1p * x1p;
        double den = rx2 * y1p * y1p + ry2 * x1p * x1p;
        double coef = Math.Sqrt(Math.Max(0, num / den)) * (largeArc == sweep ? -1 : 1);
        double cxp = coef * (rx * y1p / ry);
        double cyp = coef * (-ry * x1p / rx);
        double cx = cosp * cxp - sinp * cyp + (x1 + x2) / 2.0;
        double cy = sinp * cxp + cosp * cyp + (y1 + y2) / 2.0;
        double ux = (x1p - cxp) / rx, uy = (y1p - cyp) / ry;
        double vx = (-x1p - cxp) / rx, vy = (-y1p - cyp) / ry;
        double theta1 = Math.Atan2(uy, ux);
        double delta = Math.Atan2(ux * vy - uy * vx, ux * vx + uy * vy);
        if (!sweep && delta > 0) delta -= 2 * Math.PI;
        if (sweep && delta < 0) delta += 2 * Math.PI;
        int segs = Math.Max(1, (int)Math.Ceiling(Math.Abs(delta) / (Math.PI / 2)));
        double d = delta / segs;
        double t = 4.0 / 3.0 * Math.Tan(d / 4.0);
        double curTheta = theta1;
        double px = x1, py = y1;
        for (int i = 0; i < segs; i++)
        {
            double nextTheta = curTheta + d;
            double cos1 = Math.Cos(curTheta), sin1 = Math.Sin(curTheta);
            double cos2 = Math.Cos(nextTheta), sin2 = Math.Sin(nextTheta);
            double ex = cx + rx * cosp * cos2 - ry * sinp * sin2;
            double ey = cy + rx * sinp * cos2 + ry * cosp * sin2;
            // derivatives with respect to theta
            double dx1 = -rx * cosp * sin1 - ry * sinp * cos1;
            double dy1 = -rx * sinp * sin1 + ry * cosp * cos1;
            double dx2 = -rx * cosp * sin2 - ry * sinp * cos2;
            double dy2 = -rx * sinp * sin2 + ry * cosp * cos2;
            double c1x = px + t * dx1, c1y = py + t * dy1;
            double c2x = ex - t * dx2, c2y = ey - t * dy2;
            path.AddBezier((float)px, (float)py, (float)c1x, (float)c1y, (float)c2x, (float)c2y, (float)ex, (float)ey);
            px = ex; py = ey; curTheta = nextTheta;
        }
    }
}
