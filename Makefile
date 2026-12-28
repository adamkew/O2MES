SCHEME_BIN ?= scheme

SWISH_TEST = ./scripts/swish scripts/swish-test.ss
SEMANTICS = $(addprefix tests/,metamodel.ms model.ms plan.ms domain.ms semantics.ms behavior.ms)
# Keep missing suites visible to make while picking up newly added .ms files.
REQUIRED_MATS = $(SEMANTICS) $(addprefix tests/,calendar.ms journal.ms engine.ms protocol.ms studio.ms studio-aps.ms \
                factory-model.ms factory-greenfield.ms factory-industrial.ms factory-selection.ms factory-panel.ms factory-relations.ms factory-families.ms factory-products.ms factory-joint.ms factory-query.ms factory-references.ms factory-language.ms factory-basis.ms factory-origin.ms factory-parameter.ms factory-batch-impact.ms factory-feed-impact.ms factory-preflight.ms factory-proposal.ms factory-proposal-review.ms factory-proposal-relay.ms factory-edit-contract.ms factory-conformance.ms factory-trial-evidence.ms factory-space.ms factory-twins.ms factory-activity.ms factory-constraints.ms factory-equipment.ms factory-device-contract.ms factory-engine.ms factory-ontology.ms factory-verification.ms factory-manifest.ms \
                factory-operations.ms factory-proof.ms factory-units.ms checkpoint.ms forecast.ms shared-flow.ms smt-parity.ms \
                engine-integrity.ms factory-integrity.ms factory-simulation.ms factory-inspection.ms factory-inspection-sources.ms factory-routing.ms factory-transactions.ms factory-mom.ms)
ALL_MATS = $(sort $(REQUIRED_MATS) $(wildcard tests/*.ms))
FACTORY_MATS = $(filter tests/factory-%.ms,$(ALL_MATS))
PYTHON ?= python3
MODEL ?= examples/plant.scm
SCENARIO ?= examples/shift.scm
DB ?= .runtime/live.db
PORT ?= 7310

.PHONY: demo bootstrap serve test test-core test-network test-semantics
demo:
	./bin/mes simulate "$(MODEL)" "$(SCENARIO)"

# Local AI workflow gates always use a fresh external checkout.
.PHONY: test-agent test-agent-core test-agent-integration
test-agent:
	python3 -B .pi/harness/run.py --profile fast

test-agent-core:
	python3 -B .pi/harness/run.py --profile core

test-agent-integration:
	python3 -B .pi/harness/run.py --profile integration --allow-services

bootstrap:
	SCHEME_BIN="$(SCHEME_BIN)" ./scripts/bootstrap.sh

serve:
	@mkdir -p .runtime
	./bin/mes serve "$(MODEL)" "$(DB)" "$(PORT)"

test: test-mat test-cli test-factory-cli test-network

.PHONY: test-factory factory test-units
test-units:
	$(SWISH_TEST) tests/factory-units.ms tests/factory-manifest.ms

factory:
	./bin/mes factory examples/factory/precision.scm examples/factory/S01.scm

.PHONY: test-mat test-cli test-factory-cli test-factory-mat test-core-mat
.PHONY: test-assurance
test-assurance: web-build
	@mkdir -p test-results/p1
	$(SWISH_TEST) --progress suite-verbose --report test-results/p1/assurance.json tests/factory-assurance.ms
	node --test tests/assurance.test.mjs
	"$(PYTHON)" -B tests/assurance_gateway.py

test-mat: $(ALL_MATS)
	@mkdir -p test-results
	$(SWISH_TEST) --progress suite-verbose --report test-results/mat.json $^
	"$(PYTHON)" -B scripts/verify-mat.py
	"$(PYTHON)" -B tests/selection_gateway.py
	"$(PYTHON)" -B tests/edit_storage.py
	"$(PYTHON)" -B tests/inspection_approvals.py

test-factory: test-factory-mat test-factory-cli

test-factory-mat: $(FACTORY_MATS)
	$(SWISH_TEST) $^

test-factory-cli:
	"$(PYTHON)" tests/factory.py $(if $(FACTORY_RESULTS),"$(FACTORY_RESULTS)")
	"$(PYTHON)" -B tests/factory_semantics.py
	"$(PYTHON)" -B tests/factory_operations.py

test-semantics: $(SEMANTICS)
	$(SWISH_TEST) $^

test-core: test-core-mat test-cli

test-core-mat: $(filter-out $(FACTORY_MATS),$(ALL_MATS))
	$(SWISH_TEST) $^

test-cli:
	"$(PYTHON)" tests/cli.py

test-network: web-build
	"$(PYTHON)" -B tests/fulfillment_gateway.py
	"$(PYTHON)" -B tests/execution_consistency.py
	"$(PYTHON)" -B tests/business_gateway.py
	"$(PYTHON)" -B tests/standard_work.py
	"$(PYTHON)" -B tests/business_app.py
	"$(PYTHON)" -B tests/shadow-workbench.py
	"$(PYTHON)" tests/projects.py
	"$(PYTHON)" -B tests/semantic_http.py
	"$(PYTHON)" -B tests/factory_operations.py --network
	"$(PYTHON)" -B tests/factory_network.py
	"$(PYTHON)" tests/network.py
	"$(PYTHON)" tests/http_transport.py
	"$(PYTHON)" tests/releases.py
	"$(PYTHON)" -B tests/route_release.py
	"$(PYTHON)" -B tests/derivation.py

.PHONY: test-p0
test-p0:
	@mkdir -p test-results/p0
	$(SWISH_TEST) --progress suite-verbose --report test-results/p0/mat.json tests/factory-fulfillment.ms
	"$(PYTHON)" -B tests/fulfillment_gateway.py
	node --test tests/fulfillment.test.mjs

STUDIO_PORT ?= 7311
STUDIO_TCP_PORT ?= 7312
# bin/studio owns the development and production directory defaults.
STUDIO_DATA ?=
.PHONY: bootstrap-web web-build studio test-web test-space test-all

bootstrap-web:
	./scripts/bootstrap-web.sh

web-build:
	npm run build

studio: web-build
	./bin/studio "$(STUDIO_PORT)" "$(STUDIO_TCP_PORT)" "$(STUDIO_DATA)"

# Separate from the HTTP suites: stdin-backed Studio and temporary journals.
.PHONY: test-workspaces
test-workspaces: web-build
	./scripts/swish tests/engineering-evidence.ss
	node tests/engineering-review.mjs
	node tests/aps-browser.mjs

test-web: test-workspaces
	npm test
	"$(PYTHON)" tests/studio-http.py
	node tests/shadow-workbench.mjs
	npm run test:browser
	node tests/factory-activity.mjs
	node tests/engineering.mjs
	node tests/factory-creation.mjs
	node tests/standard-work.mjs
	node tests/business-app.mjs
	node tests/products.mjs
	node tests/model-workbench.mjs
	node tests/composition.mjs
	node tests/space-studio.mjs
	node tests/coordination.mjs
	node tests/cells.mjs
	node tests/unit-studio.mjs
	node tests/unit-assets.mjs
	node tests/layout-editor.mjs
	node tests/work-order.mjs
	node tests/space.mjs
	node tests/twin-assets.mjs
	node tests/twins.mjs

.PHONY: test-twins
test-twins: web-build
	$(SWISH_TEST) tests/factory-twins.ms tests/factory-space.ms tests/factory-engine.ms tests/smt-parity.ms
	node --test tests/twins.test.mjs
	node tests/twin-assets.mjs
	node tests/twins.mjs

.PHONY: test-machining
test-machining: web-build
	node tests/work-order.mjs --machining --keep

.PHONY: demo-fastory-industrial test-fastory-industrial
demo-fastory-industrial: web-build
	node tests/fastory.mjs --serve

test-fastory-industrial: web-build
	$(SWISH_TEST) tests/factory-device-contract.ms tests/factory-equipment.ms tests/factory-activity.ms tests/smt-parity.ms
	node tests/fastory.mjs

.PHONY: build-industrial-line test-industrial-line demo-industrial-line
build-industrial-line: industrial plants-build
	./bin/plants build-line

test-industrial-line: web-build
	"$(PYTHON)" -B tests/industrial-checkpoint.py
	node tests/industrial-line.mjs --keep

demo-industrial-line: web-build
	node tests/industrial-line.mjs --serve

.PHONY: build-plc test-plc test-industrial-station test-industrial-plc demo-industrial-plc
build-plc:
	bash scripts/build-plc.sh

test-plc:
	"$(PYTHON)" -B tests/industrial-checkpoint.py
	PATH="$$PATH:/Applications/Docker.app/Contents/Resources/bin" docker run --rm --network none --read-only --tmpfs /tmp:rw,nosuid,nodev,size=16m --cap-drop ALL \
	  -v "$(CURDIR)/scripts/industrial:/controller:ro" -v "$(CURDIR)/tests/industrial-plc.py:/scan.py:ro" \
	  o2mes/awlsim:0.78.0 python /scan.py

test-industrial-station:
	"$(PYTHON)" -B tests/industrial-station.py

test-industrial-plc: web-build test-plc test-industrial-station
	node tests/industrial-line.mjs --plc --keep

demo-industrial-plc: web-build test-plc
	node tests/industrial-line.mjs --plc --serve

.PHONY: test-unit-studio
test-unit-studio: web-build
	node --test tests/unit-model.test.mjs
	node tests/unit-studio.mjs

.PHONY: test-unit-assets
test-unit-assets: web-build
	node tests/unit-assets.mjs
	node tests/model-workbench.mjs

.PHONY: test-cells
test-cells: web-build
	node --test tests/coordination.test.mjs tests/space-units.test.mjs
	node tests/cells.mjs

.PHONY: test-coordination
test-coordination: web-build
	node --test tests/coordination.test.mjs
	node tests/coordination.mjs

.PHONY: test-space-studio
test-space-studio: web-build
	node --test tests/space-units.test.mjs
	node tests/space-studio.mjs

.PHONY: test-composition
test-composition: web-build
	node --test tests/composition.test.mjs
	node tests/composition.mjs

test-space: web-build
	$(SWISH_TEST) tests/factory-space.ms tests/factory-activity.ms tests/factory-engine.ms tests/smt-parity.ms
	node --test tests/layout-model.test.mjs
	node tests/layout-editor.mjs
	node tests/space.mjs

# swish-test writes beside each .ms file. The platform checks rerun
# selected suites and build the browser bundle, so run them only after
# both the MAT report and the browser checks have finished, even with -j.
test-all: test test-web
	$(MAKE) test-platform

.PHONY: test-platform
test-platform:
	"$(PYTHON)" -B scripts/verify-platform.py

# This drill kills and restarts its own isolated Studio. It never targets a site.
PILOT_ORDERS ?= 12
.PHONY: test-business test-standards test-pilot
test-business:
	$(SWISH_TEST) tests/factory-business.ms tests/factory-standards.ms tests/factory-review.ms tests/factory-apps.ms tests/factory-actuals.ms tests/factory-inspection.ms tests/factory-proof.ms
	"$(PYTHON)" -B tests/business_gateway.py
	"$(PYTHON)" -B tests/standard_work.py
	"$(PYTHON)" -B tests/business_app.py

test-standards: web-build
	$(SWISH_TEST) tests/factory-standards.ms tests/factory-review.ms tests/factory-apps.ms
	"$(PYTHON)" -B tests/standard_work.py
	"$(PYTHON)" -B tests/business_app.py
	node tests/standard-work.mjs
	node tests/business-app.mjs

.PHONY: test-apps
test-apps: web-build
	$(SWISH_TEST) tests/factory-apps.ms
	"$(PYTHON)" -B tests/business_app.py
	node tests/business-app.mjs

test-pilot:
	"$(PYTHON)" -B tests/pilot_reconciliation.py
	"$(PYTHON)" -B tests/pilot_reconciliation.py --gateway
	"$(PYTHON)" -B tests/pilot_smt_gateway.py
	"$(PYTHON)" -B tests/verified_gateway.py
	"$(PYTHON)" -B tests/pilot_stability.py --line smt --orders "$(PILOT_ORDERS)" --out "test-results/pilot/drill-smt-$(PILOT_ORDERS).json"

.PHONY: industrial plants-build test-shadow test-shadow-industrial test-shadow-workbench
industrial:
	bash scripts/build-industrial.sh

plants-build:
	bin/plants build

test-shadow:
	$(SWISH_TEST) tests/shadow.ms
	"$(PYTHON)" -B tests/shadow-cli.py

test-shadow-industrial:
	"$(PYTHON)" -B tests/shadow-industrial.py

test-shadow-workbench: web-build
	"$(PYTHON)" -B tests/shadow-workbench.py
	node --test tests/shadow.test.mjs
	node tests/shadow-workbench.mjs
