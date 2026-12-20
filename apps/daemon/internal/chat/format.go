package chat

import "strings"

var palette = map[string]string{
	"black": "#000000", "dark_blue": "#0000aa", "dark_green": "#00aa00", "dark_aqua": "#00aaaa",
	"dark_red": "#aa0000", "dark_purple": "#aa00aa", "gold": "#ffaa00", "gray": "#aaaaaa",
	"dark_gray": "#555555", "blue": "#5555ff", "green": "#55ff55", "aqua": "#55ffff",
	"red": "#ff5555", "light_purple": "#ff55ff", "yellow": "#ffff55", "white": "#ffffff",
}

type pushedStyle struct {
	tag   string
	prior Segment
}

// ParseMini recognizes only display color and simple decorations. Unknown,
// mismatched or unsafe tags stay literal, and no component can create actions.
func ParseMini(raw string) []Segment {
	out := make([]Segment, 0, 8)
	var style Segment
	var stack []pushedStyle
	var text strings.Builder
	flush := func() {
		if text.Len() == 0 {
			return
		}
		row := style
		row.Text = text.String()
		out = append(out, row)
		text.Reset()
	}
	for i := 0; i < len(raw); {
		if raw[i] == '\\' && i+1 < len(raw) && (raw[i+1] == '<' || raw[i+1] == '\\') {
			text.WriteByte(raw[i+1])
			i += 2
			continue
		}
		if raw[i] != '<' {
			text.WriteByte(raw[i])
			i++
			continue
		}
		end := strings.IndexByte(raw[i+1:], '>')
		if end < 0 || end > 24 {
			text.WriteByte(raw[i])
			i++
			continue
		}
		end += i + 1
		tag := strings.ToLower(raw[i+1 : end])
		if tag == "reset" {
			flush()
			stack = nil
			style = Segment{}
			i = end + 1
			continue
		}
		if strings.HasPrefix(tag, "/") && len(stack) > 0 && stack[len(stack)-1].tag == tag[1:] {
			flush()
			style = stack[len(stack)-1].prior
			stack = stack[:len(stack)-1]
			i = end + 1
			continue
		}
		next := style
		clr, ok := palette[tag]
		if colorPattern.MatchString(tag) {
			clr, ok = tag, true
		}
		if ok {
			next.Color = &clr
		} else {
			switch tag {
			case "bold":
				next.Bold = true
				ok = true
			case "italic":
				next.Italic = true
				ok = true
			case "underlined":
				next.Underlined = true
				ok = true
			case "strikethrough":
				next.Strikethrough = true
				ok = true
			}
		}
		if !ok || len(stack) >= 16 {
			text.WriteString(raw[i : end+1])
			i = end + 1
			continue
		}
		flush()
		stack = append(stack, pushedStyle{tag, style})
		style = next
		i = end + 1
	}
	flush()
	return out
}
