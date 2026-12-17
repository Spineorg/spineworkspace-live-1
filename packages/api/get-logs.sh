#!/bin/bash
cd "$(dirname "$0")"
wrangler tail --config wrangler.toml --format pretty > /tmp/wrangler-tail.log 2>&1 &
WRANGLER_PID=$!
sleep 3
curl -s -X POST https://hub-controller-api.connect-a1b.workers.dev/api/auth/register -H "Content-Type: application/json" -d '{"email":"test2@spineworkspace.com","password":"TestPass123!","name":"Test User"}' > /dev/null
sleep 3
kill $WRANGLER_PID 2>/dev/null
cat /tmp/wrangler-tail.log | grep -E "ERROR|error|Error|Exception|exception|500" | head -20
