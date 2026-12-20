def cancelled(visit: dict) -> str:
    return f"Der Besuch am {visit['day']:%d.%m.%Y} ist abgesagt."
