using System.Drawing.Drawing2D;
using System.Drawing.Text;
using EkspertizaCameraBridge;

namespace EkspertizaCameraBridge.Gui;

internal sealed class HitRegion
{
    public RectangleF Rect { get; init; }
    public string Action { get; init; } = "";
    public object? Arg { get; init; }
    public bool Enabled { get; init; } = true;
}

internal abstract class PageView : ScrollableControl
{
    protected MainForm Host { get; }
    protected readonly List<HitRegion> Regions = new();
    private int _hover = -1;
    protected int ContentBottom { get; private set; }

    protected PageView(MainForm host)
    {
        Host = host;
        AutoScroll = true;
        Dock = DockStyle.Fill;
        BackColor = UiTheme.Palette.Background;
        SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint |
                 ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
        TabStop = false;
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        var p = UiTheme.Palette;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
        g.Clear(p.Background);
        g.TranslateTransform(AutoScrollPosition.X, AutoScrollPosition.Y);
        Regions.Clear();
        float width = Math.Max(220, ClientSize.Width - (VerticalScroll.Visible ? SystemInformation.VerticalScrollBarWidth : 0) - 56);
        float x = 28;
        float y = 22;
        try
        {
            DrawPage(g, p, x, ref y, width);
        }
        catch (Exception ex)
        {
            Draw.Text(g, "Greška pri prikazu: " + ex.Message, UiFonts.Body, p.Error, new RectangleF(x, y, width, 30));
            y += 40;
        }
        y += 24;
        ContentBottom = (int)Math.Ceiling(y);
        AutoScrollMinSize = new Size(0, ContentBottom);
    }

    protected abstract void DrawPage(Graphics g, Palette p, float x, ref float y, float w);

    protected int AddHit(RectangleF rect, string action, object? arg = null, bool enabled = true)
    {
        Regions.Add(new HitRegion { Rect = rect, Action = action, Arg = arg, Enabled = enabled });
        return Regions.Count - 1;
    }

    protected bool Hovered(int index) => index >= 0 && _hover == index;

    private HitRegion? HitAt(Point location)
    {
        var v = new PointF(location.X - AutoScrollPosition.X, location.Y - AutoScrollPosition.Y);
        for (int i = Regions.Count - 1; i >= 0; i--)
            if (Regions[i].Rect.Contains(v)) return Regions[i];
        return null;
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        var hit = HitAt(e.Location);
        int idx = hit == null ? -1 : Regions.IndexOf(hit);
        if (idx != _hover)
        {
            _hover = idx;
            Cursor = hit is { Enabled: true } ? Cursors.Hand : Cursors.Default;
            Invalidate();
        }
        base.OnMouseMove(e);
    }

    protected override void OnMouseLeave(EventArgs e)
    {
        if (_hover != -1) { _hover = -1; Cursor = Cursors.Default; Invalidate(); }
        base.OnMouseLeave(e);
    }

    protected override void OnMouseClick(MouseEventArgs e)
    {
        base.OnMouseClick(e);
        if (e.Button != MouseButtons.Left) return;
        var hit = HitAt(e.Location);
        if (hit == null || !hit.Enabled) return;
        Trigger(hit.Action, hit.Arg);
    }

    internal void Trigger(string action, object? arg)
    {
        try
        {
            if (OnLocalAction(action, arg)) return;
            Host.HandleAction(action, arg);
        }
        catch (Exception ex)
        {
            Host.Logs.Error("UI akcija nije uspela: " + ex.Message);
            Host.ShowToast("Akcija nije uspela: " + ex.Message, true);
        }
    }

    protected virtual bool OnLocalAction(string action, object? arg) => false;

    public virtual void OnShown() { }

    // ---------------- shared drawing helpers ----------------

    protected static void DrawPageHeader(Graphics g, Palette p, string title, string subtitle, float x, ref float y, float w)
    {
        Draw.Text(g, title, UiFonts.PageTitle, p.Text, new RectangleF(x, y, w, 32));
        Draw.Text(g, subtitle, UiFonts.Small, p.TextMuted, new RectangleF(x, y + 34, w, 20));
        y += 68;
    }

    protected static void Card(Graphics g, Palette p, RectangleF r, float radius = 14f, bool shadow = true)
    {
        if (shadow)
        {
            var shadowRect = new RectangleF(r.X, r.Y + 3, r.Width, r.Height);
            UiTheme.FillRounded(g, shadowRect, radius, p.Dark ? Color.FromArgb(40, 0, 0, 0) : Color.FromArgb(14, 0, 0, 0));
        }
        UiTheme.FillAndStrokeRounded(g, r, radius, p.Card, p.Border, 1);
    }

    protected static void CardHover(Graphics g, Palette p, RectangleF r, float radius = 12f, bool hover = false)
    {
        UiTheme.FillAndStrokeRounded(g, r, radius, hover ? p.CardHover : p.Card, hover ? p.BorderStrong : p.Border, 1);
    }

    protected int DrawButton(Graphics g, Palette p, RectangleF r, string text, string kind = "secondary", string? icon = null,
        string action = "", object? arg = null, bool enabled = true, float fontSize = 10f)
    {
        int idx = AddHit(r, action, arg, enabled);
        bool hover = enabled && Hovered(idx);
        Color bg, fg, border;
        switch (kind)
        {
            case "primary":
                bg = !enabled ? p.ChipNeutral : hover ? p.AccentHover : p.Accent;
                fg = !enabled ? p.TextFaint : p.OnAccent;
                border = bg;
                break;
            case "danger":
                bg = !enabled ? p.ChipNeutral : hover ? p.ErrorSoft : p.Card;
                fg = !enabled ? p.TextFaint : p.Error;
                border = !enabled ? p.Border : UiTheme.Mix(p.Error, p.Card, 0.55f);
                break;
            case "ghost":
                bg = hover ? p.CardHover : Color.Transparent;
                fg = !enabled ? p.TextFaint : p.Text;
                border = Color.Transparent;
                break;
            default:
                bg = !enabled ? p.ChipNeutral : hover ? p.CardHover : p.Card;
                fg = !enabled ? p.TextFaint : p.Text;
                border = p.Border;
                break;
        }
        if (bg != Color.Transparent) UiTheme.FillAndStrokeRounded(g, r, 9, bg, border, 1);
        else if (hover) UiTheme.FillRounded(g, r, 9, p.CardHover);
        var font = fontSize >= 9.9f ? UiFonts.BodyBold : UiFonts.SmallBold;
        float iconW = string.IsNullOrEmpty(icon) ? 0 : 18f;
        var tw = Draw.MeasureText(g, text, font).Width;
        float total = tw + (iconW > 0 ? iconW + 7 : 0);
        float startX = r.X + Math.Max(8, (r.Width - total) / 2f);
        if (!string.IsNullOrEmpty(icon))
        {
            SvgIcons.Draw(g, icon!, new RectangleF(startX, r.Y + (r.Height - 16) / 2f, 16, 16), fg);
            startX += iconW + 7;
        }
        Draw.Text(g, text, font, fg, new RectangleF(startX, r.Y, tw + 6, r.Height));
        return idx;
    }

    protected static float DrawPill(Graphics g, Palette p, float x, float y, string text, Color fg, Color bg, string? icon = null)
    {
        return Draw.Pill(g, p, x, y, text, fg, bg, icon);
    }

    protected static void DrawEmptyState(Graphics g, Palette p, RectangleF card, string icon, string title, string text)
    {
        Card(g, p, card);
        float cx = card.X + card.Width / 2f;
        var iconRect = new RectangleF(cx - 19, card.Y + Math.Min(44, card.Height / 2f - 54), 38, 38);
        UiTheme.FillRounded(g, new RectangleF(iconRect.X - 10, iconRect.Y - 10, 58, 58), 18, p.ChipNeutral);
        SvgIcons.Draw(g, icon, iconRect, p.TextMuted);
        Draw.Text(g, title, UiFonts.H2, p.Text, new RectangleF(card.X + 30, card.Y + card.Height / 2f + 2, card.Width - 60, 26), StringAlignment.Center);
        Draw.Text(g, text, UiFonts.Small, p.TextMuted, new RectangleF(card.X + 40, card.Y + card.Height / 2f + 30, card.Width - 80, 40),
            StringAlignment.Center, StringAlignment.Near, wrap: true, ellipsis: false);
    }

    protected void DrawThumb(Graphics g, Palette p, PhotoView? photo, RectangleF rect, float radius = 12f)
    {
        UiTheme.FillRounded(g, rect, radius, p.ChipNeutral);
        var img = photo == null ? null : Host.GetThumb(photo, Math.Max(96, (int)Math.Max(rect.Width, rect.Height) * 2));
        if (img != null)
        {
            Draw.DrawImageRounded(g, img, rect, radius);
        }
        else
        {
            SvgIcons.Draw(g, "photo", new RectangleF(rect.X + rect.Width * 0.28f, rect.Y + rect.Height * 0.28f, rect.Width * 0.44f, rect.Height * 0.44f), p.TextFaint);
        }
    }

    protected sealed record StatusInfo(string Label, string Detail, Color Fg, Color Bg, string Icon);

    protected static StatusInfo PhotoStatus(PhotoView ph, Palette p)
    {
        if (ph.State == PhotoStates.Uploading)
        {
            int pct = ph.Size > 0 ? (int)Math.Clamp(ph.Offset * 100 / ph.Size, 0, 100) : 0;
            return new StatusInfo("Prijem u toku", $"{pct}% · {Draw.Bytes(ph.Offset)} / {Draw.Bytes(ph.Size)}", p.Accent, UiTheme.WithAlpha(p.Accent, p.Dark ? 45 : 25), "upload");
        }
        if (ph.State == PhotoStates.Rejected)
            return new StatusInfo("Odbijeno", (ph.Reason ?? "invalid") switch
            {
                PhotoReasons.HashMismatch => "SHA-256 se ne poklapa",
                "invalid_jpeg" => "Neispravan JPEG ili > 12 MP",
                _ => ph.Reason ?? "Odbijeno",
            }, p.Error, p.ErrorSoft, "circle-alert");
        if (ph.State == PhotoStates.Assigned)
            return new StatusInfo("Upisano", "Nalog " + (ph.OrderNo ?? "—"), p.Success, p.SuccessSoft, "circle-check");
        if (ph.DeliveryState is DeliveryStates.Pending or DeliveryStates.Claimed)
        {
            string kind = ph.DeliveryKind == DeliveryKinds.Manual ? "ručno" : "automatski";
            string detail = $"{kind} · nalog {ph.DeliveryOrderNo ?? "—"}";
            if (ph.DeliveryState == DeliveryStates.Claimed) detail += " · adapter obrađuje";
            return new StatusInfo("Čeka Ekspertizu", detail, p.Warning, p.WarningSoft, "wait");
        }
        string reason = ph.Reason switch
        {
            PhotoReasons.NoActiveTarget => "Nema aktivnog naloga",
            PhotoReasons.TargetChanged => "Nalog/target se promenio",
            PhotoReasons.TargetExpiredRestart => "Bridge restartovan — potrebno ručno pridruživanje",
            PhotoReasons.OrderMissing => "Nalog ne postoji u mock adapteru",
            PhotoReasons.AwaitingEkspertiza => "Čeka Ekspertizu",
            _ => ph.Reason ?? "Nedodeljeno",
        };
        if (!string.IsNullOrEmpty(ph.DeliveryLastError) && ph.DeliveryState is DeliveryStates.Failed or DeliveryStates.Cancelled)
            reason = ph.DeliveryLastError!;
        return new StatusInfo("Nedodeljeno", reason, p.Warning, p.WarningSoft, "circle-alert");
    }

    protected static bool ManualEligible(PhotoView ph)
    {
        if (ph.State != PhotoStates.Unassigned) return false;
        return ph.DeliveryState is null or DeliveryStates.Failed or DeliveryStates.Cancelled;
    }

    protected static string PhotoTitle(PhotoView ph)
    {
        return string.IsNullOrEmpty(ph.PhotoId) ? "Fotografija" : ph.PhotoId;
    }

    protected static void DrawProgress(Graphics g, Palette p, RectangleF r, float fraction, Color? fill = null)
    {
        Draw.ProgressBar(g, r, fraction, p.ChipNeutral, fill ?? p.Accent);
    }
}

// =====================================================================
// Overview
// =====================================================================
internal sealed class OverviewPage : PageView
{
    public OverviewPage(MainForm host) : base(host) { }

    protected override void DrawPage(Graphics g, Palette p, float x, ref float y, float w)
    {
        DrawPageHeader(g, p, "Pregled", "Lokalni Bridge za Ekspertiza Camera · Windows", x, ref y, w);
        var state = Host.Host.Service.AdminState();
        var now = DateTimeOffset.UtcNow;
        var target = state.ActiveTarget;
        int devices = state.Devices.Length;
        int unassigned = state.Photos.Count(ph => ph.State == PhotoStates.Unassigned);
        int assigned = state.Photos.Count(ph => ph.State == PhotoStates.Assigned);
        int waiting = state.Deliveries.Count(d => d.State is DeliveryStates.Pending or DeliveryStates.Claimed);

        float gap = 16;
        float cardW = (w - gap * 3) / 4f;
        float cardH = 112;
        DrawStat(g, p, new RectangleF(x, y, cardW, cardH), "Povezani telefoni", devices.ToString(), devices == 0 ? "nijedan telefon nije uparen" : "upareni na ovom računaru", "smartphone", p.Accent, p.Dark ? UiTheme.WithAlpha(p.Accent, 40) : UiTheme.WithAlpha(p.Accent, 22));
        DrawStat(g, p, new RectangleF(x + (cardW + gap), y, cardW, cardH), "Aktivan nalog", target?.OrderNo ?? "Nema", target == null ? "nijedan target nije otvoren" : "target lease je aktivan", "monitor", target == null ? p.TextMuted : p.Accent, target == null ? p.ChipNeutral : p.Dark ? UiTheme.WithAlpha(p.Accent, 40) : UiTheme.WithAlpha(p.Accent, 22));
        DrawStat(g, p, new RectangleF(x + (cardW + gap) * 2, y, cardW, cardH), "Čeka Ekspertizu", unassigned.ToString(), waiting > 0 ? waiting + " u redu za isporuku" : "originali čuvani na Bridge-u", "inbox", unassigned > 0 ? p.Warning : p.TextMuted, unassigned > 0 ? p.WarningSoft : p.ChipNeutral);
        DrawStat(g, p, new RectangleF(x + (cardW + gap) * 3, y, cardW, cardH), "Upisano", assigned.ToString(), "potvrđeno ACK-om adaptera", "circle-check", p.Success, p.SuccessSoft);
        y += cardH + 18;

        float leftW = w * 0.58f - 8;
        float rightW = w - leftW - 16;
        float panelH = 232;
        var targetCard = new RectangleF(x, y, leftW, panelH);
        Card(g, p, targetCard);
        Draw.Text(g, "AKTIVNI TARGET LEASE", UiFonts.TinyBold, p.TextMuted, new RectangleF(x + 22, y + 18, leftW - 44, 18));
        if (target == null)
        {
            var iconBox = new RectangleF(x + 22, y + 58, 48, 48);
            UiTheme.FillRounded(g, iconBox, 14, p.ChipNeutral);
            SvgIcons.Draw(g, "lock", new RectangleF(iconBox.X + 13, iconBox.Y + 13, 22, 22), p.TextMuted);
            Draw.Text(g, "Nema aktivnog targeta", UiFonts.H2, p.Text, new RectangleF(x + 84, y + 58, leftW - 110, 24));
            Draw.Text(g, "Fotografije se neće automatski dodeliti nijednom nalogu. Otvorite sačuvan nalog u Ekspertizi i stranica će objaviti target lease; nedodeljene fotografije možete ručno pridružiti u „Čeka Ekspertizu“.",
                UiFonts.Small, p.TextMuted, new RectangleF(x + 84, y + 84, leftW - 110, 64), wrap: true, ellipsis: false);
            DrawPill(g, p, x + 84, y + 158, "Target se nikada ne deli između instanci", p.TextMuted, p.ChipNeutral, "shield");
        }
        else
        {
            Draw.Text(g, target.OrderNo, UiFonts.Hero, p.Text, new RectangleF(x + 22, y + 44, leftW - 44, 36));
            var remaining = target.LeaseExpiresAt - now;
            int seconds = Math.Max(0, (int)Math.Ceiling(remaining.TotalSeconds));
            Draw.Text(g, $"Klijent: {target.ClientId}  ·  Target: {Draw.ShortHash(target.Id, 12)}  ·  Lease ističe za {seconds}s",
                UiFonts.Small, p.TextMuted, new RectangleF(x + 22, y + 86, leftW - 44, 20));
            double total = Math.Max(1, Host.Host.Options.TargetLeaseSeconds);
            float fraction = (float)Math.Clamp(remaining.TotalSeconds / total, 0, 1);
            DrawProgress(g, p, new RectangleF(x + 22, y + 118, leftW - 44, 8), fraction, seconds <= 5 ? p.Warning : p.Accent);
            Draw.Text(g, "Fotografija snimljena sa ovim targetom čeka adapter ACK pre nego što postane „Upisano“. Ako target istekne ili se promeni, postaje nedodeljena.",
                UiFonts.Small, p.TextMuted, new RectangleF(x + 22, y + 142, leftW - 44, 42), wrap: true, ellipsis: false);
            DrawPill(g, p, x + leftW - 176, y + 20, "Lease aktivan", p.Success, p.SuccessSoft, "circle-check");
        }

        var mockCard = new RectangleF(x + leftW + 16, y, rightW, panelH);
        Card(g, p, mockCard);
        var mock = Host.Mock;
        if (mock == null)
        {
            var catalog = state.OrderCatalog;
            bool connected = target != null;
            Draw.Text(g, "EKSPERTIZA ADAPTER", UiFonts.TinyBold, p.TextMuted, new RectangleF(mockCard.X + 22, y + 18, rightW - 44, 18));
            Draw.Text(g, connected ? "Povezana Ekspertiza" : "Adapter spreman", UiFonts.H2, connected ? p.Text : p.TextMuted,
                new RectangleF(mockCard.X + 22, y + 48, rightW - 44, 24));
            string mainText = connected
                ? $"Otvoren nalog {target!.OrderNo} · klijent {Draw.ShortHash(target.ClientId, 16)} · lease ističe za {Math.Max(0, (int)Math.Ceiling((target.LeaseExpiresAt - now).TotalSeconds))} s. Fotografije se upisuju tek posle potvrde iz Ekspertize."
                : "Otvorite sačuvan nalog u Ekspertizi; stranica automatski objavljuje target lease. Fotografije bez targeta čekaju ručno pridruživanje.";
            Draw.Text(g, mainText, UiFonts.Small, p.TextMuted, new RectangleF(mockCard.X + 22, y + 78, rightW - 44, 58), wrap: true, ellipsis: false);
            string catText = catalog.Length == 0
                ? "Katalog: još nema sačuvanih naloga"
                : $"Katalog: {catalog.Length} sačuvanih naloga" + (state.OrderCatalogUpdatedAt.HasValue ? " · sinhronizovan " + state.OrderCatalogUpdatedAt.Value.ToLocalTime().ToString("HH:mm") : "");
            Draw.Text(g, catText, UiFonts.Tiny, p.TextMuted, new RectangleF(mockCard.X + 22, y + 142, rightW - 44, 18));
            string queueText = waiting > 0
                ? $"{waiting} isporuka u redu · {assigned} upisano"
                : "Red isporuke je prazan · nema cloud-a ni korisničkih profila";
            Draw.Text(g, queueText, UiFonts.Tiny, p.TextFaint, new RectangleF(mockCard.X + 22, y + 164, rightW - 44, 36), wrap: true, ellipsis: false);
            DrawPill(g, p, mockCard.X + 22, y + 196, connected ? "Lease aktivan" : "Čeka otvoren nalog", connected ? p.Success : p.TextMuted, connected ? p.SuccessSoft : p.ChipNeutral, connected ? "circle-check" : "inbox");
        }
        else
        {
            Draw.Text(g, "MOCK ADAPTER (RAZVOJ)", UiFonts.TinyBold, p.TextMuted, new RectangleF(mockCard.X + 22, y + 18, rightW - 44, 18));
            // availability toggle
            var toggleRow = new RectangleF(mockCard.X + 16, y + 48, rightW - 32, 42);
            int togIdx = AddHit(toggleRow, "mock.toggle");
            UiTheme.FillRounded(g, toggleRow, 9, Hovered(togIdx) ? p.CardHover : Color.Transparent);
            Draw.Text(g, "Adapter dostupan", UiFonts.BodyBold, p.Text, new RectangleF(toggleRow.X + 8, toggleRow.Y, toggleRow.Width - 80, toggleRow.Height));
            DrawToggle(g, p, new RectangleF(toggleRow.Right - 52, toggleRow.Y + 10, 44, 22), mock.Available);
            var orderRow = new RectangleF(mockCard.X + 16, y + 96, rightW - 32, 38);
            int ordIdx = AddHit(orderRow, "mock.order");
            UiTheme.FillAndStrokeRounded(g, orderRow, 9, Hovered(ordIdx) ? p.CardHover : p.Layer, p.Border, 1);
            Draw.Text(g, "Aktivni nalog", UiFonts.Small, p.TextMuted, new RectangleF(orderRow.X + 10, orderRow.Y, 94, orderRow.Height));
            Draw.Text(g, mock.ActiveOrderNo ?? "Nema", UiFonts.SmallBold, p.Text, new RectangleF(orderRow.X + 100, orderRow.Y, orderRow.Width - 134, orderRow.Height), StringAlignment.Near);
            SvgIcons.Draw(g, "chevron-right", new RectangleF(orderRow.Right - 26, orderRow.Y + 11, 16, 16), p.TextFaint);
            Draw.Text(g, $"Klijent: {mock.ClientId}", UiFonts.Tiny, p.TextMuted, new RectangleF(mockCard.X + 22, y + 142, rightW - 44, 16));
            string? err = mock.LastError;
            if (!string.IsNullOrEmpty(err))
                Draw.Text(g, "Poslednja greška: " + err, UiFonts.Tiny, p.Error, new RectangleF(mockCard.X + 22, y + 164, rightW - 44, 44), wrap: true);
            else
                Draw.Text(g, "Lokalna simulacija Ekspertize (--mock-adapter): upisuje original u mock skladište i tek onda šalje ACK.",
                    UiFonts.Tiny, p.TextMuted, new RectangleF(mockCard.X + 22, y + 164, rightW - 44, 44), wrap: true, ellipsis: false);
        }
        y += panelH + 18;

        // latest photos card
        var recent = state.Photos.OrderByDescending(ph => ph.CompletedAt ?? default).ThenByDescending(ph => ph.PhotoId).Take(4).ToList();
        float recentRowH = 68;
        float recentCardH = 58 + Math.Max(1, recent.Count) * (recentRowH + 8) + 8;
        if (recent.Count == 0) recentCardH = 190;
        var recentCard = new RectangleF(x, y, w, recentCardH);
        Card(g, p, recentCard);
        Draw.Text(g, "POSLEDNJE FOTOGRAFIJE", UiFonts.TinyBold, p.TextMuted, new RectangleF(x + 22, y + 18, 240, 18));
        DrawButton(g, p, new RectangleF(recentCard.Right - 150, y + 12, 128, 32), "Svi prenosi", "ghost", "chevron-right", "nav", "transfers", true, 9.5f);
        if (recent.Count == 0)
        {
            DrawEmptyStateInner(g, p, new RectangleF(x + 16, y + 48, w - 32, recentCardH - 62), "camera", "Još nema primljenih fotografija", "Kada telefon pošalje fotografiju, original i SHA-256 biće prikazani ovde.");
        }
        else
        {
            float ry = y + 48;
            foreach (var ph in recent)
            {
                DrawPhotoRow(g, p, new RectangleF(x + 16, ry, w - 32, recentRowH), ph, compact: true);
                ry += recentRowH + 8;
            }
        }
        y += recentCardH + 8;

        Draw.Text(g, "Svi podaci ostaju lokalno na ovom računaru. Bridge ne pristupa IndexedDB bazi Ekspertize.",
            UiFonts.Tiny, p.TextFaint, new RectangleF(x, y, w, 18));
        y += 24;
    }

    private static void DrawEmptyStateInner(Graphics g, Palette p, RectangleF r, string icon, string title, string text)
    {
        SvgIcons.Draw(g, icon, new RectangleF(r.X + 20, r.Y + 18, 36, 36), p.TextMuted);
        Draw.Text(g, title, UiFonts.H2, p.Text, new RectangleF(r.X + 72, r.Y + 12, r.Width - 90, 26));
        Draw.Text(g, text, UiFonts.Small, p.TextMuted, new RectangleF(r.X + 72, r.Y + 38, r.Width - 90, 36), wrap: true, ellipsis: false);
    }

    private static void DrawStat(Graphics g, Palette p, RectangleF r, string label, string value, string sub, string icon, Color accent, Color soft)
    {
        Card(g, p, r);
        var iconBox = new RectangleF(r.X + 16, r.Y + 16, 34, 34);
        UiTheme.FillRounded(g, iconBox, 10, soft);
        SvgIcons.Draw(g, icon, new RectangleF(iconBox.X + 8, iconBox.Y + 8, 18, 18), accent);
        Draw.Text(g, label, UiFonts.Small, p.TextMuted, new RectangleF(r.X + 60, r.Y + 16, r.Width - 74, 20));
        var valueFont = value.Length > 14 ? UiFonts.H2 : UiFonts.Metric;
        Draw.Text(g, value, valueFont, p.Text, new RectangleF(r.X + 16, r.Y + 52, r.Width - 32, 34));
        Draw.Text(g, sub, UiFonts.Tiny, p.TextMuted, new RectangleF(r.X + 16, r.Y + 88, r.Width - 32, 16));
    }

    private void DrawPhotoRow(Graphics g, Palette p, RectangleF r, PhotoView ph, bool compact)
    {
        int idx = AddHit(r, "nav", "transfers");
        CardHover(g, p, r, 10, Hovered(idx));
        float th = r.Height - 16;
        DrawThumb(g, p, ph, new RectangleF(r.X + 8, r.Y + 8, th, th), 8);
        var st = PhotoStatus(ph, p);
        float textX = r.X + 16 + th;
        float textW = r.Width - (th + 30) - 170;
        Draw.Text(g, Draw.Ellipsis(PhotoTitle(ph), 38), UiFonts.BodyBold, p.Text, new RectangleF(textX, r.Y + 12, textW, 20));
        string dims = ph.Width > 0 && ph.Height > 0 ? $"{ph.Width}×{ph.Height} · {Draw.Bytes(ph.Size)}" : Draw.Bytes(ph.Size);
        Draw.Text(g, $"{dims} · SHA-256 {Draw.ShortHash(ph.Sha256, 12)}", UiFonts.Tiny, p.TextMuted, new RectangleF(textX, r.Y + 34, textW, 16));
        DrawPill(g, p, r.Right - 160, r.Y + 14, st.Label, st.Fg, st.Bg, st.Icon);
        Draw.Text(g, st.Detail, UiFonts.Tiny, p.TextMuted, new RectangleF(r.Right - 160, r.Y + 42, 148, 16), StringAlignment.Far);
    }

    private static void DrawToggle(Graphics g, Palette p, RectangleF r, bool on)
    {
        UiTheme.FillRounded(g, r, r.Height / 2f, on ? p.Accent : p.BorderStrong);
        float knobD = r.Height - 4;
        float kx = on ? r.Right - knobD - 2 : r.X + 2;
        using var knob = new SolidBrush(on ? p.OnAccent : p.Card);
        g.FillEllipse(knob, kx, r.Y + 2, knobD, knobD);
    }
}

// =====================================================================
// QR pairing
// =====================================================================
internal sealed class QrPage : PageView
{
    public QrPage(MainForm host) : base(host) { }

    protected override void DrawPage(Graphics g, Palette p, float x, ref float y, float w)
    {
        DrawPageHeader(g, p, "Uparivanje telefona", "Skenirajte QR kod u aplikaciji Ekspertiza Camera 1.0.0", x, ref y, w);
        var offer = Host.CurrentOffer;
        var now = DateTimeOffset.UtcNow;
        bool expired = offer == null || offer.ExpiresAt <= now;
        float cardH = 560;
        var card = new RectangleF(x, y, w, cardH);
        Card(g, p, card);
        float leftArea = Math.Clamp(w * 0.45f, 320f, 430f);
        float qrSize = Math.Min(356f, leftArea - 28f);
        float qrX = card.X + (leftArea - qrSize) / 2f;
        float qrY = card.Y + 38;
        var qrBox = new RectangleF(qrX, qrY, qrSize, qrSize);
        UiTheme.FillRounded(g, qrBox, 18, Color.White);
        UiTheme.StrokeRounded(g, qrBox, 18, p.Border, 1);
        var img = Host.GetQrImage();
        if (img != null && !expired)
        {
            using var attrs = new System.Drawing.Imaging.ImageAttributes();
            var dest = new RectangleF(qrBox.X + 18, qrBox.Y + 18, qrBox.Width - 36, qrBox.Height - 36);
            g.InterpolationMode = InterpolationMode.NearestNeighbor;
            g.PixelOffsetMode = PixelOffsetMode.Half;
            g.DrawImage(img, Rectangle.Round(dest), 0, 0, img.Width, img.Height, GraphicsUnit.Pixel, attrs);
            g.PixelOffsetMode = PixelOffsetMode.Default;
        }
        else if (img != null)
        {
            using var attrs = new System.Drawing.Imaging.ImageAttributes();
            attrs.SetColorMatrix(new System.Drawing.Imaging.ColorMatrix { Matrix33 = 0.25f });
            var dest = new RectangleF(qrBox.X + 18, qrBox.Y + 18, qrBox.Width - 36, qrBox.Height - 36);
            g.DrawImage(img, Rectangle.Round(dest), 0, 0, img.Width, img.Height, GraphicsUnit.Pixel, attrs);
            UiTheme.FillRounded(g, new RectangleF(qrBox.X + 52, qrBox.Y + qrBox.Height / 2f - 28, qrBox.Width - 104, 56), 14, p.WarningSoft);
            Draw.Text(g, "QR kod je istekao", UiFonts.H2, p.Warning, new RectangleF(qrBox.X + 52, qrBox.Y + qrBox.Height / 2f - 28, qrBox.Width - 104, 56), StringAlignment.Center);
        }
        else
        {
            Draw.Text(g, "QR kod nije dostupan", UiFonts.BodyBold, p.TextMuted, qrBox, StringAlignment.Center);
        }
        Draw.Text(g, expired ? "Kod više nije važeći" : "Jednokratni QR kod važi još " + Math.Max(0, (int)Math.Ceiling((offer!.ExpiresAt - now).TotalSeconds)) + " s",
            UiFonts.SmallBold, expired ? p.Warning : p.TextMuted,
            new RectangleF(card.X + 16, qrY + qrSize + 12, leftArea - 32, 24), StringAlignment.Center);
        Draw.Text(g, "QR sadrži pin servera; tajna se ne prikazuje u logovima.", UiFonts.Tiny, p.TextFaint,
            new RectangleF(card.X + 16, qrY + qrSize + 36, leftArea - 32, 18), StringAlignment.Center);

        float rx = card.X + leftArea + 22;
        float rw = card.Right - rx - 26;
        float ry = card.Y + 36;
        Draw.Text(g, "Kako upariti telefon", UiFonts.H2, p.Text, new RectangleF(rx, ry, rw, 28));
        ry += 42;
        string[] steps =
        {
            "1.  Povežite telefon i računar na istu privatnu mrežu (Wi‑Fi ili USB tethering).",
            "2.  Otvorite aplikaciju Ekspertiza Camera na telefonu.",
            "3.  Dodirnite ikonu QR u zaglavlju početnog ekrana.",
            "4.  Skenirajte ovaj QR kod. Telefon i Bridge razmenjuju mTLS sertifikate.",
        };
        foreach (var step in steps)
        {
            Draw.Text(g, step, UiFonts.Body, p.Text, new RectangleF(rx, ry, rw, 38), wrap: true, ellipsis: false);
            ry += 42;
        }
        ry += 4;
        var meta = new RectangleF(rx, ry, rw, 124);
        UiTheme.FillAndStrokeRounded(g, meta, 12, p.Layer, p.Border, 1);
        float my = meta.Y + 12;
        Draw.Text(g, "Bridge ID", UiFonts.Tiny, p.TextMuted, new RectangleF(meta.X + 14, my, 90, 16));
        Draw.Text(g, Host.Host.Identity.BridgeId, UiFonts.Mono, p.Text, new RectangleF(meta.X + 100, my - 2, meta.Width - 114, 18));
        my += 26;
        Draw.Text(g, "Adresa", UiFonts.Tiny, p.TextMuted, new RectangleF(meta.X + 14, my, 90, 16));
        Draw.Text(g, Host.Host.Options.PrimaryAdvertiseAddress + " : " + Host.Host.Options.Port, UiFonts.Mono, p.Text, new RectangleF(meta.X + 100, my - 2, meta.Width - 114, 18));
        my += 26;
        Draw.Text(g, "Server pin", UiFonts.Tiny, p.TextMuted, new RectangleF(meta.X + 14, my, 90, 16));
        Draw.Text(g, Draw.ShortHash(Host.Host.Identity.ServerSpkiSha256Hex, 32), UiFonts.Mono, p.Text, new RectangleF(meta.X + 100, my - 2, meta.Width - 114, 18));
        my += 26;
        Draw.Text(g, "mDNS", UiFonts.Tiny, p.TextMuted, new RectangleF(meta.X + 14, my, 90, 16));
        Draw.Text(g, Host.Host.Options.EnableMdns ? (Host.Host.MdnsRunning ? "aktivan · UDP " + Host.Host.Options.MdnsPort : "greška") : "onemogućen", UiFonts.Small, Host.Host.Options.EnableMdns && Host.Host.MdnsRunning ? p.Success : p.Warning, new RectangleF(meta.X + 100, my - 1, meta.Width - 114, 18));
        ry += 140;
        DrawButton(g, p, new RectangleF(rx, ry, 172, 38), "Novi QR kod", "primary", "refresh-cw", "qr.new", null, true);
        DrawButton(g, p, new RectangleF(rx + 182, ry, 172, 38), "Kopiraj URI", "secondary", "copy", "qr.copy", null, offer != null && !expired);
        ry += 54;
        Draw.Text(g, "Ako telefon ne može da skenira, kopirajte URI i otvorite ga na telefonu. QR je jednokratni i važi 5 minuta.",
            UiFonts.Tiny, p.TextMuted, new RectangleF(rx, ry, rw, 36), wrap: true, ellipsis: false);
        y += cardH + 8;
    }
}

// =====================================================================
// Paired devices
// =====================================================================
internal sealed class DevicesPage : PageView
{
    public DevicesPage(MainForm host) : base(host) { }

    protected override void DrawPage(Graphics g, Palette p, float x, ref float y, float w)
    {
        var state = Host.Host.Service.AdminState();
        DrawPageHeader(g, p, "Povezani telefoni", state.Devices.Length == 0 ? "Nijedan telefon još nije uparen" : $"{state.Devices.Length} uparena telefona", x, ref y, w);
        if (state.Devices.Length == 0)
        {
            DrawEmptyState(g, p, new RectangleF(x, y, w, 300), "smartphone", "Nema povezanih telefona",
                "Otvorite stranicu Uparivanje i pokažite QR kod u aplikaciji Ekspertiza Camera. Uređaj se pamti lokalno dok ga ne uklonite.");
            y += 306;
            return;
        }
        foreach (var d in state.Devices)
        {
            var r = new RectangleF(x, y, w, 104);
            Card(g, p, r);
            var av = new RectangleF(r.X + 18, r.Y + 24, 56, 56);
            UiTheme.FillAndStrokeRounded(g, av, 16, p.Layer, p.Border, 1);
            SvgIcons.Draw(g, "smartphone", new RectangleF(av.X + 16, av.Y + 16, 24, 24), p.Accent);
            Draw.Text(g, d.Name, UiFonts.H2, p.Text, new RectangleF(r.X + 90, r.Y + 18, r.Width - 300, 24));
            Draw.Text(g, $"Device ID {d.DeviceId} · uparen {Draw.LocalTime(d.PairedAt)} · SPKI {Draw.ShortHash(d.Spki, 16)}",
                UiFonts.Small, p.TextMuted, new RectangleF(r.X + 90, r.Y + 46, r.Width - 300, 18));
            string seen = d.LastSeenAt.HasValue ? "Poslednja aktivnost: " + Draw.LocalTime(d.LastSeenAt) : "Nije bilo aktivnosti od pokretanja Bridge-a";
            Draw.Text(g, seen, UiFonts.Tiny, p.TextFaint, new RectangleF(r.X + 90, r.Y + 68, r.Width - 300, 16));
            DrawButton(g, p, new RectangleF(r.Right - 142, r.Y + 34, 118, 36), "Ukloni", "danger", "trash", "device.revoke", d.DeviceId, true, 9.2f);
            y += 116;
        }
        Draw.Text(g, "Uklanjanje uređaja odbija buduće mTLS zahteve tog telefona; već primljeni originali ostaju na Bridge-u.",
            UiFonts.Tiny, p.TextFaint, new RectangleF(x, y + 4, w, 18));
        y += 28;
    }
}

// =====================================================================
// Transfers
// =====================================================================
internal sealed class TransfersPage : PageView
{
    public string Filter { get; set; } = "all";
    public TransfersPage(MainForm host) : base(host) { }

    protected override bool OnLocalAction(string action, object? arg)
    {
        if (action == "filter.transfers")
        {
            Filter = arg?.ToString() ?? "all";
            AutoScrollPosition = new Point(0, 0);
            Invalidate();
            return true;
        }
        return false;
    }

    protected override void DrawPage(Graphics g, Palette p, float x, ref float y, float w)
    {
        var state = Host.Host.Service.AdminState();
        DrawPageHeader(g, p, "Prenosi fotografija", "Svi primljeni originali, SHA-256 i status isporuke", x, ref y, w);
        var photos = state.Photos.OrderByDescending(ph => ph.CompletedAt ?? default).ThenByDescending(ph => ph.PhotoId).ToList();
        int countAll = photos.Count;
        int countWaiting = photos.Count(ph => ph.State == PhotoStates.Unassigned);
        int countDone = photos.Count(ph => ph.State == PhotoStates.Assigned);
        int countIssue = photos.Count(ph => ph.State == PhotoStates.Rejected || (ph.State == PhotoStates.Unassigned && ph.DeliveryState is null or DeliveryStates.Failed or DeliveryStates.Cancelled));
        var tabs = new (string Key, string Label, int Count)[]
        {
            ("all", "Sve", countAll), ("waiting", "Čeka Ekspertizu", countWaiting), ("done", "Upisano", countDone), ("issues", "Odbijeno / nedodeljeno", countIssue),
        };
        float tx = x;
        foreach (var (key, label, count) in tabs)
        {
            string text = $"{label}  {count}";
            float tw = Draw.MeasureText(g, text, UiFonts.SmallBold).Width + 24;
            var r = new RectangleF(tx, y, tw, 34);
            bool active = Filter == key;
            int idx = AddHit(r, "filter.transfers", key);
            bool hover = Hovered(idx);
            UiTheme.FillAndStrokeRounded(g, r, 17, active ? p.Accent : hover ? p.CardHover : p.Card, active ? p.Accent : p.Border, 1);
            Draw.Text(g, text, UiFonts.SmallBold, active ? p.OnAccent : p.Text, r, StringAlignment.Center, StringAlignment.Center);
            tx += tw + 8;
        }
        y += 52;

        List<PhotoView> list = Filter switch
        {
            "waiting" => photos.Where(ph => ph.State == PhotoStates.Unassigned).ToList(),
            "done" => photos.Where(ph => ph.State == PhotoStates.Assigned).ToList(),
            "issues" => photos.Where(ph => ph.State == PhotoStates.Rejected || (ph.State == PhotoStates.Unassigned && ph.DeliveryState is null or DeliveryStates.Failed or DeliveryStates.Cancelled)).ToList(),
            _ => photos,
        };
        if (list.Count == 0)
        {
            DrawEmptyState(g, p, new RectangleF(x, y, w, 260), "photo", "Nema fotografija za prikaz",
                "Kada Ekspertiza Camera pošalje fotografiju, original se čuva na Bridge-u i pojavljuje se u ovoj listi.");
            y += 266;
            return;
        }
        foreach (var ph in list)
        {
            DrawTransferCard(g, p, new RectangleF(x, y, w, 112), ph);
            y += 124;
        }
    }

    private void DrawTransferCard(Graphics g, Palette p, RectangleF r, PhotoView ph)
    {
        Card(g, p, r);
        DrawThumb(g, p, ph, new RectangleF(r.X + 16, r.Y + 16, 80, 80), 12);
        var st = PhotoStatus(ph, p);
        float tx = r.X + 112;
        float tw = r.Width - 112 - 208;
        Draw.Text(g, Draw.Ellipsis(PhotoTitle(ph), 60), UiFonts.BodyBold, p.Text, new RectangleF(tx, r.Y + 14, tw, 22));
        string meta = ph.Width > 0 && ph.Height > 0 ? $"{ph.Width}×{ph.Height} · {Draw.Bytes(ph.Size)}" : Draw.Bytes(ph.Size);
        Draw.Text(g, meta + " · " + Draw.LocalTime(ph.CompletedAt), UiFonts.Small, p.TextMuted, new RectangleF(tx, r.Y + 38, tw, 18));
        Draw.Text(g, "SHA-256 " + (string.IsNullOrEmpty(ph.Sha256) ? "—" : ph.Sha256), UiFonts.Mono, p.TextMuted, new RectangleF(tx, r.Y + 60, tw, 18));
        string extra = ph.State switch
        {
            PhotoStates.Assigned => $"Nalog {ph.OrderNo} · izvor {ph.AssignmentSource ?? "—"}",
            PhotoStates.Unassigned when ph.DeliveryState is DeliveryStates.Pending or DeliveryStates.Claimed => $"Red isporuke: {ph.DeliveryKind} → {ph.DeliveryOrderNo} · pokušaji {ph.DeliveryAttempts}",
            PhotoStates.Unassigned => "Čuva se original; čeka ručno pridruživanje",
            PhotoStates.Rejected => "Original nije prihvaćen; nije upisan u Ekspertizu",
            _ => "",
        };
        Draw.Text(g, extra, UiFonts.Tiny, p.TextFaint, new RectangleF(tx, r.Y + 82, tw, 16));
        Draw.Text(g, st.Detail, UiFonts.Tiny, p.TextMuted, new RectangleF(r.Right - 184, r.Y + 64, 168, 18), StringAlignment.Far);
        DrawPill(g, p, r.Right - 184, r.Y + 22, st.Label, st.Fg, st.Bg, st.Icon);
        if (ph.State == PhotoStates.Uploading)
            DrawProgress(g, p, new RectangleF(r.Right - 184, r.Y + 52, 168, 6), ph.Size > 0 ? ph.Offset / (float)ph.Size : 0f);
    }
}

// =====================================================================
// Waiting for Ekspertiza
// =====================================================================
internal sealed class PendingPage : PageView
{
    public PendingPage(MainForm host) : base(host) { }

    protected override void DrawPage(Graphics g, Palette p, float x, ref float y, float w)
    {
        var state = Host.Host.Service.AdminState();
        var pending = state.Photos.Where(ph => ph.State == PhotoStates.Unassigned)
            .OrderBy(ph => ph.CompletedAt ?? default).ThenBy(ph => ph.PhotoId).ToList();
        DrawPageHeader(g, p, "Čeka Ekspertizu", "Originali sačuvani dok adapter ne potvrdi upis u IndexedDB", x, ref y, w);
        Draw.Text(g, "Fotografije se nikada ne preusmeravaju automatski na drugi nalog. Ako se nalog promeni ili nema aktivnog targeta, fotografija ostaje ovde i može se ručno pridružiti sačuvanom nalogu.",
            UiFonts.Small, p.TextMuted, new RectangleF(x, y, w, 38), wrap: true, ellipsis: false);
        y += 48;
        if (pending.Count == 0)
        {
            DrawEmptyState(g, p, new RectangleF(x, y, w, 280), "circle-check", "Nema fotografija koje čekaju Ekspertizu",
                "Sve primljene fotografije su ili upisane u nalog (uz ACK adaptera) ili još nisu primljene.");
            y += 286;
            return;
        }
        foreach (var ph in pending)
        {
            DrawPendingCard(g, p, new RectangleF(x, y, w, 128), ph);
            y += 140;
        }
        Draw.Text(g, "Mock adapter u Fazi 1 zamenjuje Ekspertizu: original se kopira u mock skladište, proverava SHA-256 i tek tada ACK menja status u „Upisano“.",
            UiFonts.Tiny, p.TextFaint, new RectangleF(x, y, w, 18));
        y += 26;
    }

    private void DrawPendingCard(Graphics g, Palette p, RectangleF r, PhotoView ph)
    {
        Card(g, p, r);
        DrawThumb(g, p, ph, new RectangleF(r.X + 16, r.Y + 18, 92, 92), 14);
        var st = PhotoStatus(ph, p);
        float tx = r.X + 126;
        float buttonW = 164;
        float textW = r.Width - 126 - buttonW - 40;
        Draw.Text(g, Draw.Ellipsis(PhotoTitle(ph), 48), UiFonts.BodyBold, p.Text, new RectangleF(tx, r.Y + 16, textW, 22));
        Draw.Text(g, $"{ph.Width}×{ph.Height} · {Draw.Bytes(ph.Size)} · SHA-256 {Draw.ShortHash(ph.Sha256, 20)}",
            UiFonts.Small, p.TextMuted, new RectangleF(tx, r.Y + 40, textW, 18));
        Draw.Text(g, st.Detail, UiFonts.Small, p.TextMuted, new RectangleF(tx, r.Y + 62, textW, 18));
        string extra = ph.DeliveryState is DeliveryStates.Pending or DeliveryStates.Claimed
            ? "Sačekajte mock adapter ili ga uključite u Pregledu."
            : "Ručno pridruživanje je eksplicitna radnja i validira se pre upisa.";
        Draw.Text(g, extra, UiFonts.Tiny, p.TextFaint, new RectangleF(tx, r.Y + 86, textW, 18));
        DrawPill(g, p, tx, r.Y + 104, st.Label, st.Fg, st.Bg, st.Icon);
        bool eligible = ManualEligible(ph);
        string arg = ph.DeviceId + "|" + ph.PhotoId;
        if (eligible)
            DrawButton(g, p, new RectangleF(r.Right - buttonW - 20, r.Y + 44, buttonW, 40), "Pridruži nalogu", "primary", "chevron-right", "photo.manual", arg, true);
        else
        {
            var box = new RectangleF(r.Right - buttonW - 20, r.Y + 46, buttonW, 36);
            UiTheme.FillRounded(g, box, 9, p.ChipNeutral);
            Draw.Text(g, ph.DeliveryState == DeliveryStates.Claimed ? "Adapter obrađuje…" : "Čeka red isporuke", UiFonts.Small, p.TextMuted, box, StringAlignment.Center, StringAlignment.Center);
        }
    }
}

// =====================================================================
// Errors / diagnostics
// =====================================================================
internal sealed class ErrorsPage : PageView
{
    public ErrorsPage(MainForm host) : base(host) { }

    protected override void DrawPage(Graphics g, Palette p, float x, ref float y, float w)
    {
        DrawPageHeader(g, p, "Greške i dijagnostika", "Lokalni log bez tajni, tokena i sadržaja fotografija", x, ref y, w);
        DrawButton(g, p, new RectangleF(x, y, 190, 36), "Kopiraj dijagnostiku", "secondary", "copy", "errors.copy", null, true, 9.5f);
        DrawButton(g, p, new RectangleF(x + 202, y, 190, 36), "Otvori folder podataka", "secondary", "folder", "errors.folder", null, true, 9.5f);
        y += 52;
        var state = Host.Host.Service.AdminState();
        var info = new RectangleF(x, y, w, 122);
        Card(g, p, info);
        var lines = new (string Label, string Value)[]
        {
            ("Bridge ID", state.BridgeId),
            ("Verzija", state.Version),
            ("Data folder", state.DataDir),
            ("Portovi", $"LAN HTTPS {state.Port} · adapter {state.AdapterPort} · mDNS UDP {state.MdnsPort} · {(Host.Host.MdnsRunning ? "mDNS radi" : "mDNS ne radi")}"),
        };
        float iy = info.Y + 14;
        foreach (var (label, value) in lines)
        {
            Draw.Text(g, label, UiFonts.Tiny, p.TextMuted, new RectangleF(info.X + 18, iy, 100, 18));
            Draw.Text(g, Draw.Ellipsis(value, 150), UiFonts.Mono, p.Text, new RectangleF(info.X + 122, iy - 2, info.Width - 140, 18));
            iy += 23;
        }
        y += 136;
        var logs = Host.Logs.Snapshot().OrderByDescending(e => e.Time).Take(300).ToList();
        Draw.Text(g, $"LOG ({logs.Count}) · {Host.Logs.FilePath}", UiFonts.TinyBold, p.TextMuted, new RectangleF(x, y, w, 18));
        y += 24;
        if (logs.Count == 0)
        {
            DrawEmptyState(g, p, new RectangleF(x, y, w, 220), "shield", "Nema zabeleženih grešaka", "Bridge trenutno radi bez prijavljenih problema.");
            y += 226;
            return;
        }
        foreach (var e in logs)
        {
            var r = new RectangleF(x, y, w, 34);
            bool isErr = e.Level == "ERROR";
            bool isWarn = e.Level == "WARN";
            Color fg = isErr ? p.Error : isWarn ? p.Warning : p.TextMuted;
            Color bg = isErr ? p.ErrorSoft : isWarn ? p.WarningSoft : p.Layer;
            UiTheme.FillAndStrokeRounded(g, r, 8, bg, isErr ? UiTheme.Mix(p.Error, p.Card, 0.65f) : p.Border, 1);
            Draw.Text(g, e.Time.ToLocalTime().ToString("HH:mm:ss"), UiFonts.Mono, p.TextFaint, new RectangleF(r.X + 10, r.Y, 68, r.Height));
            Draw.Text(g, e.Level, UiFonts.TinyBold, fg, new RectangleF(r.X + 82, r.Y, 48, r.Height));
            Draw.Text(g, e.Message, UiFonts.Small, p.Text, new RectangleF(r.X + 136, r.Y, r.Width - 150, r.Height));
            y += 38;
        }
    }
}
