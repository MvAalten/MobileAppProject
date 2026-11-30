# make up             -> use the phone over USB if plugged in, else Wi-Fi; start Metro, open in Expo Go
# make up             -> use the phone over USB if plugged in, else Wi-Fi; start Metro, open in Expo Go
PHONE ?= 192.168.2.1
DEV := $(PHONE):5555

.PHONY: up
up:
	@dev=$$(adb devices | awk 'NR>1 && $$2=="device" && $$1 !~ /[:.]/ {print $$1; exit}'); \
	if [ -n "$$dev" ]; then echo "Using USB phone $$dev"; else \
	  adb connect $(DEV) | grep -q connected || { \
	    echo "No USB phone and not reachable at $(DEV). On your phone, check:"; \
	    echo "  1. USB cable plugged in and 'Allow USB debugging' accepted, or"; \
	    echo "  2. Same Wi-Fi + Developer options > Wireless debugging ON"; \
	    echo "  (phone IP changed? make up PHONE=192.168.2.x, shown on the Wireless debugging screen)"; \
	    exit 1; }; \
	  dev=$(DEV); fi; \
	adb -s $$dev reverse tcp:8081 tcp:8081 || exit 1; \
	(timeout 120 sh -c 'until curl -sf localhost:8081/status >/dev/null; do sleep 1; done' && \
	  adb -s $$dev shell am start -a android.intent.action.VIEW -d exp://127.0.0.1:8081 host.exp.exponent >/dev/null) & \
	npx expo start --localhost
