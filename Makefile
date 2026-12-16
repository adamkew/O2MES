SCHEME_BIN ?= scheme
PYTHON ?= python3
MODEL ?= examples/plant.scm
SCENARIO ?= examples/shift.scm
DB ?= .runtime/live.db
PORT ?= 7310

.PHONY: demo bootstrap serve test test-core test-network test-semantics
demo:
	./bin/mes simulate "$(MODEL)" "$(SCENARIO)"

bootstrap:
	SCHEME_BIN="$(SCHEME_BIN)" ./scripts/bootstrap.sh

serve:
	@mkdir -p .runtime
	./bin/mes serve "$(MODEL)" "$(DB)" "$(PORT)"

test: test-core test-factory test-network

.PHONY: test-factory factory
factory:
	./bin/mes factory examples/factory/precision.scm examples/factory/S01.scm

test-factory:
	"$(SCHEME_BIN)" --script tests/factory-model.ss
	./scripts/swish tests/factory-engine.ss
	"$(PYTHON)" tests/factory.py $(if $(FACTORY_RESULTS),"$(FACTORY_RESULTS)")

test-semantics:
	"$(SCHEME_BIN)" --script tests/metamodel.ss
	"$(SCHEME_BIN)" --script tests/model.ss
	"$(SCHEME_BIN)" --script tests/plan.ss
	"$(SCHEME_BIN)" --script tests/domain.ss
	"$(SCHEME_BIN)" --script tests/semantics.ss
	"$(SCHEME_BIN)" --script tests/behavior.ss

test-core: test-semantics
	"$(SCHEME_BIN)" --script tests/calendar.ss
	./scripts/swish tests/journal.ss
	./scripts/swish tests/engine.ss
	./scripts/swish tests/protocol.ss
	./scripts/swish tests/studio.ss
	"$(PYTHON)" tests/cli.py

test-network:
	"$(PYTHON)" tests/projects.py
	"$(PYTHON)" -B tests/factory_network.py
	"$(PYTHON)" tests/network.py
	"$(PYTHON)" tests/http_transport.py
	"$(PYTHON)" tests/releases.py

STUDIO_PORT ?= 7311
STUDIO_TCP_PORT ?= 7312
STUDIO_DATA ?= .runtime/studio
.PHONY: bootstrap-web web-build studio test-web test-all

bootstrap-web:
	./scripts/bootstrap-web.sh

web-build:
	npm run build

studio: web-build
	./bin/studio "$(STUDIO_PORT)" "$(STUDIO_TCP_PORT)" "$(STUDIO_DATA)"

test-web: web-build
	npm test
	"$(PYTHON)" tests/studio-http.py
	npm run test:browser

test-all: test test-web
