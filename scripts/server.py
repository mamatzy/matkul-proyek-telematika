import asyncio, json, random, time
import websockets
from websockets.asyncio.server import serve

DIRS = ["N", "E", "S", "W"]
ORDER = ["N", "E", "S"]            # W masih safe mode, dilewati FSM
OPPOSITE = {"N": "S", "S": "N", "E": "W", "W": "E"}
SETS, COLORS = ("straight", "right"), ("RED", "YELLOW", "GREEN")

clients = set()
blank = lambda c="RED": {d: {"straight": c, "right": c} for d in DIRS}
dur = lambda v: max(15, min(60, 12 + v * 2))
now = lambda: time.strftime("%H:%M:%S")

st = {
    "idx": 0, "total": 42, "left": 42, "emergency": False, "manual": False,
    "signals": blank(), "clock": now(), "cpu": 0, "ram": 0, "logs": [],
    # TODO: ganti dengan hasil hitung YOLO dari node kamera
    "vehicles": {"N": 15, "E": 9, "S": 12, "W": 6},
}

def log(kind, msg):
    st["logs"] = ([{"t": now(), "kind": kind, "msg": msg}] + st["logs"])[:20]

def cpu_temp():
    try: return round(int(open("/sys/class/thermal/thermal_zone0/temp").read()) / 1000, 1)
    except OSError: return 0

def ram_pct():
    m = {l.split(":")[0]: int(l.split()[1]) for l in open("/proc/meminfo")}
    return round(100 * (1 - m["MemAvailable"] / m["MemTotal"]), 1)

def conflicts(a, b):
    if a[0] == b[0]: return False
    if OPPOSITE[a[0]] == b[0]: return a[1] != b[1]
    return True

def apply(msg):
    t = msg.get("type")
    if t == "emergency":
        st["emergency"] = not st["emergency"]
        log("emg", "Emergency all-red " + ("on" if st["emergency"] else "off"))
        # TODO: tulis semua pin GPIO ke merah
    elif t == "manual-toggle" and not st["emergency"]:
        st["manual"] = not st["manual"]
        if st["manual"]: st["signals"] = blank()   # mulai dari semua merah
        log("manual", "Manual override " + ("on" if st["manual"] else "off"))
    elif t == "manual-all" and st["manual"] and not st["emergency"]:
        st["signals"] = blank()
        log("manual", "Manual: all heads set to RED")
    elif t == "manual-set" and st["manual"] and not st["emergency"]:
        d, s, c = msg.get("dir"), msg.get("set"), msg.get("color")
        if d not in DIRS or s not in SETS or c not in COLORS: return
        if c != "RED":
            for d2 in DIRS:
                for s2 in SETS:
                    if st["signals"][d2][s2] != "RED" and conflicts((d, s), (d2, s2)):
                        log("warn", f"Rejected {d} {s} {c}: conflicts with {d2} {s2}")
                        return
        st["signals"][d][s] = c
        log("manual", f"Manual: {d} {s} set to {c}")
        # TODO: tulis pin GPIO untuk d/s ke warna c

def tick():
    st["clock"], st["cpu"], st["ram"] = now(), cpu_temp(), ram_pct()
    if st["emergency"] or st["manual"]: return
    st["left"] -= 1
    if st["left"] <= 0:
        st["idx"] = (st["idx"] + 1) % len(ORDER)
        d = ORDER[st["idx"]]
        st["total"] = st["left"] = dur(st["vehicles"][d])
        log("fsm", f"Phase changed: {d} green for {st['total']}s")

def broadcast():
    websockets.broadcast(clients, json.dumps({"type": "state", "state": st}))

async def handler(ws):
    clients.add(ws)
    print("client connected")
    try:
        await ws.send(json.dumps({"type": "state", "state": st}))
        async for raw in ws:
            try: msg = json.loads(raw)
            except ValueError: continue
            print("cmd:", msg)
            apply(msg)
            broadcast()
    finally:
        clients.discard(ws)

async def main():
    async with serve(handler, "0.0.0.0", 8765):
        while True:
            await asyncio.sleep(1)
            tick()
            broadcast()

asyncio.run(main())
