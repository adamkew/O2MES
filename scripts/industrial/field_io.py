"""Process image transport on the dedicated Compose network, not a host port."""
import hashlib
import json
import os
import socket


def digest(x):
    return hashlib.sha256(json.dumps(x, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def holders(line):
    return [line.retained(key, x) for key, x in line.active.items() if x["phase"] == "running"]


def scan(line, msg, phase, point=None):
    passive = bool(msg.get('inspect')) and not msg['start'] and not msg['dispatch']
    request = dict(session=msg['session'], seq=msg['seq'], phase=phase, digest=digest(msg),
                   count=len(msg['start']), actual=len(line.starts), inspect=passive,
                   approval=msg.get('approval', ''), witness=digest(holders(line)) if passive else '-', point=point)
    with socket.create_connection((os.environ['PLC_HOST'], 10001), timeout=4) as sock:
        sock.sendall(json.dumps(request).encode() + b'\n')
        with sock.makefile('rb') as f:
            data = f.readline(4096)
    if not data:
        raise ConnectionError('PLC offline, instruction retained')
    reply = json.loads(data)
    if (reply['seq'] != msg['seq'] or reply['digest'] != request['digest']
            or reply['action'] == 'hold'):
        raise ConnectionError('PLC interlock closed')
    return reply


def field_inventory(line, seq, boot):
    # Independent of the primary token -> part mapping. Read the actual
    # fixture, vehicle payload or crane queue and the native part marking.
    slots = []
    for key, job in line.active.items():
        if job["phase"] != "running":
            continue
        if key in line.vehicles:
            vehicle = line.vehicles[key]
            slot = vehicle['load'][0] if len(vehicle['load']) == 1 else None
            state = vehicle['state']
        else:
            station = line.p.find(key)
            slot = (station.queue[0] if station.queue else None) if station is line.store else station.part
            state = station.state
        if slot is not None:
            slots.append(dict(machine=key, piece=slot['id'], job=slot['order'], lot=slot['lot'], state=state))
    return dict(seq=seq, boot=boot, stamp=line.stamp, sim=int(line.p.t), starts=len(line.starts), slots=slots)


def snapshot_io(line, snapshot, permit):
    snapshot['plc'] = permit
    if permit['health'] == 'ok':
        if permit['starts'] != len(line.starts):
            raise ValueError('PLC and physical start counters diverged')
        return
    # The primary readback remains degraded throughout the lock. Do not
    # repair it just because an operator requests a second sample.
    snapshot['holder_digest'] = digest(snapshot['retained'])
    if line.drill:
        seen = snapshot['retained']
        if permit['health'] == 'corrupt' and seen:
            seen.pop(0)
        elif permit['health'] == 'missing' and len(seen) >= 2:
            seen[1]['piece'] = seen[0]['piece']
