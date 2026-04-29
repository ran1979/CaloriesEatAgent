#!/usr/bin/env bash
set -euo pipefail

CMD=${1:-help}

case "$CMD" in
  restart)
    echo "Restarting stack..."
    docker compose up -d --remove-orphans
    docker compose logs --tail=20 calorie-agent
    ;;
  rebuild)
    echo "Rebuilding and restarting..."
    docker compose up -d --build --remove-orphans
    docker compose logs --tail=20 calorie-agent
    ;;
  logs)
    docker compose logs -f calorie-agent
    ;;
  status)
    docker compose ps
    ;;
  reset)
    echo "Full reset — wipes all data!"
    read -r -p "Are you sure? [y/N] " confirm
    [[ "$confirm" =~ ^[Yy]$ ]] || { echo "Aborted."; exit 0; }
    docker compose down -v --remove-orphans
    docker compose up -d --build
    ;;
  stop)
    docker compose down --remove-orphans
    ;;
  *)
    echo "Usage: $0 {restart|rebuild|logs|status|reset|stop}"
    ;;
esac
