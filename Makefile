.PHONY: db lint test demo standalone image cluster phone bench

db:
	docker compose up -d --wait

lint:
	.venv/bin/ruff check src tests && .venv/bin/ruff format --check src tests && .venv/bin/lint-imports

test:
	.venv/bin/pytest

demo:
	scripts/demo.sh

# The runtime on its own with the example organization, from Docker alone (ARCHITECTURE.md, "On its own"): builds it,
# starts it and waits until it answers. Stop it with `docker compose -f standalone/compose.yaml down`.
standalone:
	docker compose -f standalone/compose.yaml up --build --detach --wait
	@echo "Musterfirma: http://localhost:8480/"

# The runtime's image under the name self-host's compose.yaml asks for, so `docker compose up` there finds it
# on this machine. It is pushed nowhere; publishing it is a step of its own.
IMAGE ?= ghcr.io/inferdopt/runtime:latest
image:
	docker build --file standalone/Dockerfile --tag $(IMAGE) .

cluster:
	.venv/bin/module-platform cluster

# every screen of the catalog's modules at the phone sizes, in a core of its own (scripts/phone_check.py)
phone:
	.venv/bin/python scripts/phone_check.py

# The factory's benchmark (scripts/bench.py): WISH=small (default) or big; it spends model money.
bench:
	.venv/bin/python scripts/bench.py $(or $(WISH),small)
