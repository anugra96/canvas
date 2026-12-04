SHELL := /bin/bash

.PHONY: install dev api web test lint typecheck build clean e2e e2e-prod verify terraform-validate hooks deploy-local stack-up stack-down stack-logs

install:
	npm install

dev:
	npm run dev

api:
	npm run dev -w api

web:
	npm run dev -w web

test:
	npm run test

lint:
	npm run lint

typecheck:
	npm run typecheck

build:
	npm run build

e2e:
	cd web && npx playwright test

e2e-prod: build
	cd web && npx playwright test -c playwright.prod.config.ts

verify: typecheck lint test terraform-validate build e2e e2e-prod

# terraform fmt -check and validate on the AWS Terraform export; skipped when terraform is not installed.
terraform-validate:
	@if command -v terraform >/dev/null 2>&1; then \
		npx tsx scripts/terraform-validate.ts; \
	else \
		echo "terraform-validate: skipped, terraform is not on PATH"; \
	fi

# Run make verify before every git push (once per clone).
hooks:
	git config core.hooksPath scripts/git-hooks

# Verify, then rebuild and restart api and web on the local Docker stack; rolls back if checks fail.
deploy-local:
	scripts/deploy-local.sh

clean:
	rm -rf api/.data web/dist api/dist mcp/dist

stack-up:
	docker compose up --build -d

stack-down:
	docker compose down

stack-logs:
	docker compose logs -f api web
