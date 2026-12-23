// element.style.name = value. A style that is one of a few fixed texts becomes a class of its own per value, with a
// rule that counts as much as an inline style: more than any ordinary rule, less than one with !important.

const COLOUR_NAMES = new Set(`aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown
burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray
darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue
darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite
forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki
lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey
lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen
magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen
mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange
orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple
rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray
slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen
transparent currentcolor`.split(/\s+/));

const NUMBER = '\\d+(?:\\.\\d+)?', LENGTH = `(?:0|${NUMBER}(?:px|em|rem|%|vh|vw|ch|pt))`;
const isColour = v => COLOUR_NAMES.has(v.toLowerCase()) || /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(v) ||
  new RegExp(`^rgba?\\(${NUMBER}, ?${NUMBER}, ?${NUMBER}(?:, ?${NUMBER})?\\)$`).test(v) || new RegExp(`^hsla?\\(${NUMBER}, ?${NUMBER}%, ?${NUMBER}%(?:, ?${NUMBER})?\\)$`).test(v);
const words = list => { const set = new Set(list.split(' ')); return { check: v => set.has(v), readable: true }; };
const pattern = (source, group) => { const r = new RegExp(`^(?:${source})$`); return { check: v => r.test(v), group }; };
const colour = group => ({ check: isColour, group });
const POSITIVE = pattern(LENGTH), ANY = pattern(`auto|-?${LENGTH}`), SIZE = pattern(`auto|${LENGTH}`), LIMIT = pattern(`none|${LENGTH}`);
const TURN = `rotate\\(-?${NUMBER}(?:deg|turn)\\)|scale\\(${NUMBER}\\)|translate[XY]\\(-?${LENGTH}\\)|translate\\(-?${LENGTH}, ?-?${LENGTH}\\)`;

/** '0 0 40px yellow': two to four lengths and a colour. */
const splitColour = v => /^(.*?) ((?:rgb|hsl)a?\(.*\)|[^ ]+)$/.exec(v);
const shadow = { check: v => { const m = splitColour(v); return v === 'none' || Boolean(m) && isColour(m[2]) && new RegExp(`^(?:inset )?-?${LENGTH}(?: -?${LENGTH}){1,2}$`).test(m[1]); } };
const isLine = v => { const m = splitColour(v); return v === 'none' || Boolean(m) && isColour(m[2]) && new RegExp(`^${LENGTH} (?:solid|dashed|dotted|double)$`).test(m[1]); };

/** What can be set, and to what. `group` names a shorthand: two members of one group on one element are refused. */
const PROPERTIES = {
  display: words('none block inline inline-block flex inline-flex grid inline-grid contents table'),
  visibility: words('visible hidden collapse'),
  fontWeight: words('normal bold bolder lighter 100 200 300 400 500 600 700 800 900'),
  fontStyle: words('normal italic oblique'),
  textDecoration: words('none underline overline line-through'),
  textAlign: words('left right center justify start end'),
  textTransform: words('none uppercase lowercase capitalize'),
  cursor: words('auto default pointer not-allowed wait progress help move grab grabbing text crosshair'),
  pointerEvents: words('auto none'),
  position: words('static relative absolute fixed sticky'),
  color: colour(), backgroundColor: colour('background'), background: colour('background'), borderColor: colour('border'), outlineColor: colour('outline'),
  boxShadow: shadow, textShadow: shadow, border: { check: isLine, group: 'border' }, outline: { check: isLine, group: 'outline' },
  opacity: pattern(NUMBER), zIndex: pattern('auto|-?\\d+'), order: pattern('-?\\d+'),
  width: SIZE, height: SIZE, minWidth: SIZE, minHeight: SIZE, maxWidth: LIMIT, maxHeight: LIMIT,
  fontSize: pattern(`xx-small|x-small|small|medium|large|x-large|xx-large|smaller|larger|${LENGTH}`),
  borderRadius: POSITIVE, letterSpacing: pattern(`normal|-?${LENGTH}`), lineHeight: pattern(`normal|${NUMBER}|${LENGTH}`), gap: POSITIVE,
  padding: pattern(LENGTH, 'padding'), margin: pattern(`auto|-?${LENGTH}`, 'margin'),
  ...Object.fromEntries(['Top', 'Right', 'Bottom', 'Left'].flatMap(side => [
    [`padding${side}`, pattern(LENGTH, 'padding')], [`margin${side}`, pattern(`auto|-?${LENGTH}`, 'margin')], [side.toLowerCase(), ANY]])),
  transform: pattern(`none|(?:${TURN})(?: (?:${TURN}))*`),
};

export const styleProperty = name => (Object.hasOwn(PROPERTIES, name) ? PROPERTIES[name] : null);
export const cssName = name => name.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`);
export const jsName = name => name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

/** The declarations of a style="" attribute as [name, value], or null when it is not simple. */
export function declarations(attribute) {
  if (!/^[\w\s:;.#%(),-]*$/.test(attribute)) return null;
  const out = [];
  for (const part of attribute.split(';')) {
    if (!part.trim()) continue;
    const m = /^\s*(-?[a-z][-a-z]*)\s*:\s*(.*?)\s*$/is.exec(part);
    if (!m) return null;
    out.push([m[1].toLowerCase(), m[2]]);
  }
  return out;
}

/** Do two properties, such as background and background-color, say something about the same thing? */
export function overlaps(css, name) {
  if (css === cssName(name)) return false;
  const group = PROPERTIES[name].group ?? cssName(name).split('-')[0], other = css.split('-')[0];
  return css === 'all' || css === 'font' && /^(font|lineHeight)/.test(name) || css === 'inset' && /^(top|right|bottom|left)$/.test(name) ||
    (css === group || PROPERTIES[name].group === other) && !(css === 'border-radius' || name === 'borderRadius') || css.startsWith(`${cssName(name)}-`);
}

/** A selector part that counts as much as five ids and changes nothing about what is matched. */
export const STRONG = `:not(${'#offscript-none'.repeat(5)})`;
