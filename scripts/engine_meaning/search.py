"""Engine 2 (by meaning), step 2: the hadiths and verses closest in meaning to a passage of a lecture. Experimental.

    from search import Search
    s = Search("data/v6/meaning"); s.find(["the sheikh's words ..."])  # [[{"ids": [...], "text", "score", "near", "shared"}, ...]]

score = near (closeness in meaning, 0 to 1) + WORDS * shared (how much of the passage's rare words the text has).
It never changes the lecture's words: it only says which text to show beside them.
"""
import collections, json, math, re
from pathlib import Path
import numpy as np
from index import embed, load_model

TASK = "Instruct: Given a passage of an Arabic lecture that retells a hadith or a verse in other words, find the original text\nQuery:"
WORDS = 0.3
LEAST = 2        # a passage with fewer telling words («عن النبي صلى الله عليه وسلم») is like every hadith: no answer
SET_PHRASES = re.compile(r"(?:صلى|صلي) الله عليه (?:و(?:على |علي )?(?:آله|اله) )?وسلم|عليه الصلاة والسلام|رضي الله (?:تعالى )?عنه(?:ما|م|ا)?|رحمه الله(?: تعالى)?|عز وجل|جل وعلا|(?:سبحانه|تبارك) وتعالى")
TALK = {"قال", "يقول", "رسول", "نبي", "نبينا", "الله", "حديث", "احاديث", "صحيح", "يعني", "هذا", "هذه", "ذلك", "الذي", "التي", "شيخ"}
FOLD = str.maketrans({"أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا", "ى": "ي", "ة": "ه", "ؤ": "و", "ئ": "ي", "ء": None})


def stems(text):
    """The words without vowels, prefixes and endings: a light cut, enough to match «يصومون» with «الصوم» rarely, «المؤمن» with «مؤمن» always."""
    out = set()
    for w in re.findall(r"[ء-ي]+", re.sub("[\u064b-\u0652\u0670\u0640]", "", text).translate(FOLD)):
        w = re.sub(r"^(?:وال|فال|بال|كال|لل|ال|و|ف)(?=...)", "", w)
        w = re.sub(r"(?:هما|كما|هم|كم|ها|نا|وا|ون|ين|ات|ه|ك|ي)$", "", w) if len(w) > 4 else w
        if len(w) > 2:
            out.add(w)
    return out


class Search:
    def __init__(self, folder, device="cuda"):
        folder = Path(folder)
        self.texts = json.loads((folder / "ids.json").read_text())
        self.v = np.concatenate([np.load(f) for f in sorted(folder.glob("[0-9]*.npy"))]).astype(np.float32)
        if len(self.v) != len(self.texts):
            raise SystemExit(f"the index is not finished: {len(self.v)} of {len(self.texts)}")
        self.where = collections.defaultdict(list)
        for k, (t, _) in enumerate(self.texts):
            for w in stems(t):
                self.where[w].append(k)
        self.tok, self.model = load_model(device)

    def find(self, passages, top=5):
        passages = [SET_PHRASES.sub(" ", p) for p in passages]
        q = np.concatenate([embed([TASK + p], self.tok, self.model, 256) for p in passages])
        out = []
        for p, near in zip(passages, q @ self.v.T):
            shared = np.zeros(len(self.texts), np.float32); total = 0
            for w in stems(p) - TALK:
                rare = math.log(len(self.texts) / (1 + len(self.where.get(w, ()))))
                total += rare
                if w in self.where:
                    shared[self.where[w]] += rare
            shared /= total or 1
            if len(stems(p) - TALK) < LEAST:
                out.append([]); continue
            score, rows, seen = near + WORDS * shared, [], set()
            for k in np.argsort(-score)[:200]:
                text, ids = self.texts[k]
                if seen & set(ids):
                    continue
                seen |= set(ids)
                rows.append({"ids": ids, "text": text, "score": float(score[k]), "near": float(near[k]), "shared": float(shared[k])})
                if len(rows) == top:
                    break
            out.append(rows)
        return out
