"""The YouTube downloader waits and asks again when it is refused (features/lectures/media.py). No network."""

import pytest
import yt_dlp

from wahy.features.lectures import media
from wahy.features.lectures.media import YOUTUBE_TRIES, MediaError, youtube_fetcher


def fake_youtube(monkeypatch, refuse: int, error: str = "HTTP Error 403: Forbidden") -> list[str]:
    """yt-dlp that refuses the first `refuse` formats. Returns the formats it was asked for."""
    asked: list[str] = []

    class Fake:
        def __init__(self, options):
            self.options = options

        def __enter__(self):
            return self

        def __exit__(self, *_):
            return None

        def extract_info(self, _url, download):
            asked.append(self.options["format"])
            if len(asked) <= refuse:
                raise yt_dlp.utils.DownloadError(f"ERROR: unable to download video data: {error}")
            with open(self.options["outtmpl"].replace("%(ext)s", "mp4"), "wb") as f:
                f.write(b"sound")
            return {"title": "درس", "duration": 60}

    monkeypatch.setattr(yt_dlp, "YoutubeDL", Fake)
    monkeypatch.setattr(media.time, "sleep", lambda _s: None)
    return asked


@pytest.mark.parametrize("refuse", [0, 1, 4])
def test_a_refused_file_is_asked_for_again(tmp_path, monkeypatch, refuse):
    asked = fake_youtube(monkeypatch, refuse)
    got = youtube_fetcher("https://youtu.be/x", tmp_path / "yt_a", lambda _p: None)
    assert (got.path.name, got.title) == ("yt_a.mp4", "درس") and asked == [f for f, _ in YOUTUBE_TRIES[: refuse + 1]]


def test_it_gives_up_with_the_reason(tmp_path, monkeypatch):
    asked = fake_youtube(monkeypatch, 9)
    with pytest.raises(MediaError, match="403"):
        youtube_fetcher("https://youtu.be/x", tmp_path / "yt_a", lambda _p: None)
    assert len(asked) == len(YOUTUBE_TRIES)


def test_another_problem_is_told_at_once(tmp_path, monkeypatch):
    asked = fake_youtube(monkeypatch, 9, "This video is private")
    with pytest.raises(MediaError, match="private"):
        youtube_fetcher("https://youtu.be/x", tmp_path / "yt_a", lambda _p: None)
    assert len(asked) == 1


def test_it_can_be_cancelled_while_it_waits(tmp_path, monkeypatch):
    asked = fake_youtube(monkeypatch, 9)

    def cancel(_percent):
        raise KeyboardInterrupt

    with pytest.raises(KeyboardInterrupt):
        youtube_fetcher("https://youtu.be/x", tmp_path / "yt_a", cancel)
    assert len(asked) == 1
