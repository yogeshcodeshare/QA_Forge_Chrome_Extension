"""
Phase 3.2: the PDF fonts (Noto, SIL Open Font License) cut down to the characters QA Forge documents need.
Run once after updating the @expo-google-fonts packages:  python scripts/build-pdf-fonts.py
Output: public/fonts/qf-sans(-bold).ttf, qf-arabic(-bold).ttf (+ the license).
"""
from fontTools import subset
from fontTools.ttLib import TTFont
import os, shutil
NM = 'node_modules/@expo-google-fonts/'
OUT = 'public/fonts/'
# Latin (+ extended), Greek, Cyrillic, Devanagari, punctuation, currencies (₹ € £ ﷼ …), letter-like, maths minus
SANS = 'U+0000-024F,U+0300-036F,U+0370-03FF,U+0400-052F,U+0900-097F,U+1E00-1EFF,U+2000-206F,U+20A0-20CF,U+2100-214F,U+2212,U+A8E0-A8FF'
# Arabic, its presentation forms (jsPDF shapes Arabic into these), basic Latin and digits
ARABIC = 'U+0000-00FF,U+0600-06FF,U+0750-077F,U+08A0-08FF,U+FB50-FDFF,U+FE70-FEFF,U+2000-206F,U+FDFC'
jobs = [
  ('noto-sans/400Regular/NotoSans_400Regular.ttf', 'qf-sans.ttf', SANS),
  ('noto-sans/700Bold/NotoSans_700Bold.ttf', 'qf-sans-bold.ttf', SANS),
  ('noto-sans-arabic/400Regular/NotoSansArabic_400Regular.ttf', 'qf-arabic.ttf', ARABIC),
  ('noto-sans-arabic/700Bold/NotoSansArabic_700Bold.ttf', 'qf-arabic-bold.ttf', ARABIC),
]
os.makedirs(OUT, exist_ok=True)
for src, dst, uni in jobs:
    opts = subset.Options()
    # jsPDF does no OpenType shaping (it maps characters to glyphs, Arabic through its presentation forms):
    # the GSUB / GPOS tables would only add size
    opts.layout_features = []
    opts.drop_tables += ['GSUB', 'GPOS', 'GDEF']
    opts.name_IDs = ['*']
    opts.notdef_outline = True
    opts.hinting = False
    f = TTFont(NM + src)
    s = subset.Subsetter(opts)
    s.populate(unicodes=subset.parse_unicodes(uni))
    s.subset(f)
    f.save(OUT + dst)
    print(dst, os.path.getsize(OUT + dst))
lic = NM + 'noto-sans/LICENSE_FONT'
if os.path.exists(lic):
    shutil.copy(lic, OUT + 'OFL.txt')
