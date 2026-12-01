from types import SimpleNamespace

from scripts.train_env_v2 import _make_checkpoint_callback


def test_checkpoint_callback_syncs_last_and_best_at_interval(tmp_path):
    source_dir = tmp_path / "run" / "weights"
    checkpoint_dir = tmp_path / "drive"
    source_dir.mkdir(parents=True)
    last = source_dir / "last.pt"
    best = source_dir / "best.pt"
    last.write_bytes(b"epoch-1")
    best.write_bytes(b"best-1")

    callback = _make_checkpoint_callback(checkpoint_dir, every_epochs=2)
    trainer = SimpleNamespace(epoch=0, last=last, best=best)
    callback(trainer)
    assert not (checkpoint_dir / "last.pt").exists()

    trainer.epoch = 1
    callback(trainer)
    assert (checkpoint_dir / "last.pt").read_bytes() == b"epoch-1"
    assert (checkpoint_dir / "best.pt").read_bytes() == b"best-1"

    last.write_bytes(b"epoch-3")
    trainer.epoch = 2
    callback(trainer)
    assert (checkpoint_dir / "last.pt").read_bytes() == b"epoch-1"

    trainer.epoch = 3
    callback(trainer)
    assert (checkpoint_dir / "last.pt").read_bytes() == b"epoch-3"
    assert not list(checkpoint_dir.glob("*.tmp"))


def test_checkpoint_callback_does_not_require_best_before_first_best(tmp_path):
    last = tmp_path / "run" / "last.pt"
    last.parent.mkdir()
    last.write_bytes(b"last")
    best = last.with_name("best.pt")
    checkpoint_dir = tmp_path / "drive"

    callback = _make_checkpoint_callback(checkpoint_dir, every_epochs=1)
    callback(SimpleNamespace(epoch=0, last=last, best=best))

    assert (checkpoint_dir / "last.pt").read_bytes() == b"last"
    assert not (checkpoint_dir / "best.pt").exists()
