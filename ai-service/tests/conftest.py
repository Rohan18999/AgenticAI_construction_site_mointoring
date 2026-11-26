import os

import pytest

# Tests import a model checkpoint; allow an override without editing files.
os.environ.setdefault("MODEL_PATH", "models/ppe_v1.pt")
os.environ.setdefault("MODEL_VERSION", "models/ppe_v1.pt")
os.environ.setdefault("CLASS_FILTER", "0-11")
