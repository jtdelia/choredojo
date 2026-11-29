# CI runs `make lint`, `make test`, and `make build`.

.PHONY: lint test build check deploy deploy-dry-run

node_modules/.package-lock.json: package-lock.json
	npm ci

lint: node_modules/.package-lock.json
	npm run lint
	npm run check
	@if command -v shellcheck >/dev/null 2>&1; then \
		shellcheck scripts/deploy.sh; \
	else \
		echo "shellcheck not installed; skipping scripts/deploy.sh lint"; \
	fi

test: node_modules/.package-lock.json
	npm test

build: node_modules/.package-lock.json
	npm run build

check: lint test build

deploy:
	./scripts/deploy.sh

deploy-dry-run:
	./scripts/deploy.sh --dry-run
