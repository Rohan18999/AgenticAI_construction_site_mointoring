.PHONY: setup dev test test-backend test-ai test-frontend build clean

setup:
	cd backend && npm install
	cd frontend && npm install
	cd ai-service && python3.13 -m venv .venv && ./.venv/bin/pip install -r requirements.txt

dev:
	./scripts/dev.sh

test: test-backend test-ai test-frontend

test-backend:
	cd backend && npm test

test-ai:
	cd ai-service && ./.venv/bin/pytest -q

test-frontend:
	cd frontend && npm test

build:
	cd frontend && npm run build

e2e:
	./e2e_test.sh

clean:
	rm -rf frontend/dist backend/coverage frontend/coverage
