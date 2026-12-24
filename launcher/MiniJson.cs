using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace EkspertizaLauncher
{
    /// <summary>Dependency-free JSON parser/writer for small launcher/manifest/config documents.</summary>
    internal static class MiniJson
    {
        public static object Parse(string text)
        {
            if (text == null) throw new FormatException("JSON je prazan.");
            if (text.Length > 0 && text[0] == '\uFEFF') text = text.Substring(1);
            int i = 0;
            object value = ParseValue(text, ref i);
            SkipWs(text, ref i);
            if (i != text.Length) throw new FormatException("Neočekivani sadržaj posle JSON vrednosti.");
            return value;
        }

        static void SkipWs(string s, ref int i)
        {
            while (i < s.Length && (s[i] == ' ' || s[i] == '\t' || s[i] == '\r' || s[i] == '\n')) i++;
        }

        static object ParseValue(string s, ref int i)
        {
            SkipWs(s, ref i);
            if (i >= s.Length) throw new FormatException("Neočekivani kraj JSON-a.");
            char c = s[i];
            if (c == '{') return ParseObject(s, ref i);
            if (c == '[') return ParseArray(s, ref i);
            if (c == '"') return ParseString(s, ref i);
            if (c == 't' && Match(s, i, "true")) { i += 4; return true; }
            if (c == 'f' && Match(s, i, "false")) { i += 5; return false; }
            if (c == 'n' && Match(s, i, "null")) { i += 4; return null; }
            if (c == '-' || (c >= '0' && c <= '9')) return ParseNumber(s, ref i);
            throw new FormatException("Neočekivani JSON karakter na poziciji " + i);
        }

        static bool Match(string s, int i, string token)
        {
            return s.Length - i >= token.Length && string.CompareOrdinal(s, i, token, 0, token.Length) == 0;
        }

        static Dictionary<string, object> ParseObject(string s, ref int i)
        {
            var o = new Dictionary<string, object>(StringComparer.Ordinal);
            i++; SkipWs(s, ref i);
            if (i < s.Length && s[i] == '}') { i++; return o; }
            while (true)
            {
                SkipWs(s, ref i);
                if (i >= s.Length || s[i] != '"') throw new FormatException("Očekivan naziv polja u JSON objektu.");
                string key = ParseString(s, ref i);
                SkipWs(s, ref i);
                if (i >= s.Length || s[i] != ':') throw new FormatException("Očekivano ':' u JSON objektu.");
                i++;
                object val = ParseValue(s, ref i);
                o[key] = val;
                SkipWs(s, ref i);
                if (i >= s.Length) throw new FormatException("Nezatvoren JSON objekat.");
                if (s[i] == ',') { i++; continue; }
                if (s[i] == '}') { i++; return o; }
                throw new FormatException("Očekivano ',' ili '}' u JSON objektu.");
            }
        }

        static List<object> ParseArray(string s, ref int i)
        {
            var a = new List<object>();
            i++; SkipWs(s, ref i);
            if (i < s.Length && s[i] == ']') { i++; return a; }
            while (true)
            {
                a.Add(ParseValue(s, ref i));
                SkipWs(s, ref i);
                if (i >= s.Length) throw new FormatException("Nezatvoren JSON niz.");
                if (s[i] == ',') { i++; continue; }
                if (s[i] == ']') { i++; return a; }
                throw new FormatException("Očekivano ',' ili ']' u JSON nizu.");
            }
        }

        static string ParseString(string s, ref int i)
        {
            if (s[i] != '"') throw new FormatException("Očekivan string.");
            i++;
            var sb = new StringBuilder();
            while (i < s.Length)
            {
                char c = s[i++];
                if (c == '"') return sb.ToString();
                if (c == '\\')
                {
                    if (i >= s.Length) throw new FormatException("Nezavršen escape u stringu.");
                    char e = s[i++];
                    switch (e)
                    {
                        case '"': sb.Append('"'); break;
                        case '\\': sb.Append('\\'); break;
                        case '/': sb.Append('/'); break;
                        case 'b': sb.Append('\b'); break;
                        case 'f': sb.Append('\f'); break;
                        case 'n': sb.Append('\n'); break;
                        case 'r': sb.Append('\r'); break;
                        case 't': sb.Append('\t'); break;
                        case 'u':
                            if (i + 4 > s.Length) throw new FormatException("Neispravan \\u escape.");
                            int code;
                            if (!int.TryParse(s.Substring(i, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out code)) throw new FormatException("Neispravan \\u escape.");
                            sb.Append((char)code); i += 4; break;
                        default: throw new FormatException("Nepoznat escape u stringu.");
                    }
                }
                else if (c < 0x20) throw new FormatException("Kontrolni karakter u JSON stringu.");
                else sb.Append(c);
            }
            throw new FormatException("Nezavršen JSON string.");
        }

        static object ParseNumber(string s, ref int i)
        {
            int start = i;
            if (s[i] == '-') i++;
            while (i < s.Length && s[i] >= '0' && s[i] <= '9') i++;
            bool isFloat = false;
            if (i < s.Length && s[i] == '.') { isFloat = true; i++; while (i < s.Length && s[i] >= '0' && s[i] <= '9') i++; }
            if (i < s.Length && (s[i] == 'e' || s[i] == 'E')) { isFloat = true; i++; if (i < s.Length && (s[i] == '+' || s[i] == '-')) i++; while (i < s.Length && s[i] >= '0' && s[i] <= '9') i++; }
            string tok = s.Substring(start, i - start);
            if (!isFloat)
            {
                long l;
                if (long.TryParse(tok, NumberStyles.Integer, CultureInfo.InvariantCulture, out l)) return l;
            }
            double d;
            if (!double.TryParse(tok, NumberStyles.Float, CultureInfo.InvariantCulture, out d)) throw new FormatException("Neispravan broj u JSON-u.");
            return d;
        }

        public static string Stringify(object value)
        {
            var sb = new StringBuilder();
            Write(sb, value);
            return sb.ToString();
        }

        static void Write(StringBuilder sb, object v)
        {
            if (v == null) { sb.Append("null"); return; }
            if (v is string) { WriteString(sb, (string)v); return; }
            if (v is bool) { sb.Append(((bool)v) ? "true" : "false"); return; }
            if (v is int || v is long) { sb.Append(Convert.ToInt64(v, CultureInfo.InvariantCulture).ToString(CultureInfo.InvariantCulture)); return; }
            if (v is double) { double d = (double)v; sb.Append(double.IsNaN(d) || double.IsInfinity(d) ? "null" : d.ToString("R", CultureInfo.InvariantCulture)); return; }
            if (v is float) { sb.Append(Convert.ToDouble(v, CultureInfo.InvariantCulture).ToString("R", CultureInfo.InvariantCulture)); return; }
            if (v is IDictionary<string, object>)
            {
                sb.Append('{'); bool first = true;
                foreach (var kv in (IDictionary<string, object>)v)
                {
                    if (!first) sb.Append(','); first = false;
                    WriteString(sb, kv.Key); sb.Append(':'); Write(sb, kv.Value);
                }
                sb.Append('}'); return;
            }
            if (v is System.Collections.IEnumerable)
            {
                sb.Append('['); bool first = true;
                foreach (var item in (System.Collections.IEnumerable)v)
                {
                    if (!first) sb.Append(','); first = false;
                    Write(sb, item);
                }
                sb.Append(']'); return;
            }
            WriteString(sb, Convert.ToString(v, CultureInfo.InvariantCulture));
        }

        static void WriteString(StringBuilder sb, string s)
        {
            sb.Append('"');
            foreach (char c in s)
            {
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20 || c > 0x7E) sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                        else sb.Append(c);
                        break;
                }
            }
            sb.Append('"');
        }

        public static Dictionary<string, object> AsObject(object v) { return v as Dictionary<string, object>; }
        public static List<object> AsArray(object v) { return v as List<object>; }
        public static string GetString(Dictionary<string, object> o, string key, string def = null)
        {
            object v; return o != null && o.TryGetValue(key, out v) && v is string ? (string)v : def;
        }
        public static bool GetBool(Dictionary<string, object> o, string key, bool def)
        {
            object v; return o != null && o.TryGetValue(key, out v) && v is bool ? (bool)v : def;
        }
        public static long GetLong(Dictionary<string, object> o, string key, long def)
        {
            object v;
            if (o == null || !o.TryGetValue(key, out v)) return def;
            if (v is long) return (long)v;
            if (v is double) return (long)(double)v;
            return def;
        }
        public static double GetDouble(Dictionary<string, object> o, string key, double def)
        {
            object v;
            if (o == null || !o.TryGetValue(key, out v)) return def;
            if (v is double) return (double)v;
            if (v is long) return (long)v;
            return def;
        }
    }
}
