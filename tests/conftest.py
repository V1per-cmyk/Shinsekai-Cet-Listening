"""Load this checkout's package without depending on its installation folder name."""
import importlib.util
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    "cet_listening", root / "__init__.py", submodule_search_locations=[str(root)],
)
module = importlib.util.module_from_spec(spec)
sys.modules["cet_listening"] = module
spec.loader.exec_module(module)
