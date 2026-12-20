from __future__ import annotations

from module_platform.activity.recorder import record_step
from module_platform.data.session import Recorder
from module_platform.graph.knowledge import follow

# Every data step (record viewed, list viewed, search, record created/updated/deleted, action
# run) is handed to each recorder with the session it happened in, inside its transaction.
# The activity log registers here; with nothing registered nothing is recorded.
recorders: list[Recorder] = [record_step, follow]
