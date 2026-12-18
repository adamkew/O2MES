"""FASTory field gateway. No access to the MES project or its device credential."""
import asyncio
import json
import os

from amqtt.broker import Broker
from amqtt.client import MQTTClient
from asyncua import Server, ua
from pymodbus.datastore import ModbusSequentialDataBlock, ModbusServerContext, ModbusSlaveContext
from pymodbus.server import StartAsyncTcpServer

SESSION = os.environ["LINE_SESSION"]


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


async def connect():
    for _ in range(60):
        try:
            return await asyncio.open_connection("plant", 6300, limit=1048576)
        except OSError:
            await asyncio.sleep(.1)
    raise RuntimeError("No field controller")


async def main():
    reader, writer = await connect()
    greeting = json.loads(await reader.readline())
    if greeting["run"] != SESSION:
        raise RuntimeError("Wrong plant")
    seq = greeting["seq"]
    slave = ModbusSlaveContext(hr=ModbusSequentialDataBlock(0, [0] * 64))
    context = ModbusServerContext(slaves={41: slave}, single=False)
    mb = asyncio.create_task(StartAsyncTcpServer(context=context, address=("0.0.0.0", 5020)))
    server = Server()
    await server.init()
    server.set_endpoint("opc.tcp://0.0.0.0:4840")
    server.set_security_policy([ua.SecurityPolicyType.NoSecurity])
    ns = await server.register_namespace("urn:o2mes:line")
    if ns != 2:
        raise RuntimeError("Wrong UA namespace")
    node = await server.nodes.objects.add_variable(ua.NodeId("Line/Snapshot", ns), "Snapshot", "{}")
    await server.start()
    broker = Broker({"listeners": {"default": {"type": "tcp", "bind": "0.0.0.0:1883"}},
                     "plugins": {"amqtt.plugins.authentication.AnonymousAuthPlugin": {"allow_anonymous": True}}})
    await broker.start()
    client = MQTTClient()
    await client.connect("mqtt://127.0.0.1:1883/")
    topic = "o2mes/" + SESSION
    await client.subscribe([(topic + "/command", 1)])
    print(encode(dict(ready=SESSION, **greeting)))
    last = None
    while True:
        if mb.done():
            mb.result()
        packet = await client.deliver_message()
        if getattr(packet, "retain", False):
            continue
        msg = json.loads(packet.data)
        if msg.get("session") != SESSION or msg["seq"] < seq:
            continue
        if last and msg == last["rx"]:
            # QoS 1 redelivery. No second scan, movement, or start.
            print(encode(dict(echo=seq)))
            reply = last["tx"]
        elif not (seq + 1 == msg["seq"] == msg["request"]["seq"] <= 65535 and
                  msg["request"]["session"]["run"] == SESSION):
            reply = dict(session=SESSION, seq=msg["seq"], error="Stale or conflicting command")
        else:
            writer.write((encode(msg["request"]) + "\n").encode())
            await writer.drain()
            data = json.loads(await asyncio.wait_for(reader.readline(), 10))
            seq = data["seq"]
            if seq != msg["seq"] or data["session"] != msg["request"]["session"]:
                raise RuntimeError("Field sequence mismatch")
            regs = data["registers"]
            common = dict(session=SESSION, seq=seq, sim=data["time"], stamp=regs[1])
            ticks = data["ticks"]
            snapshot = dict(**common, project=data["session"], frames=data["frames"],
                            retained=data["retained"], snapshot=ticks.pop())
            reply = dict(**common, raw=data["raw"], history=ticks)
            # One scan is visible to both readers before its receipt is published.
            slave.setValues(3, 0, regs)
            await node.write_value(encode(snapshot))
            last = dict(rx=msg, tx=reply, ua=snapshot, hr=regs)
            # Docker's chunked log driver can split a UTF-8 code point.
            # Use escaped JSON in the audit copy only.
            print(json.dumps(last, ensure_ascii=True, separators=(",", ":")))
        await client.publish(topic + "/receipt", encode(reply).encode(), qos=1)


if __name__ == "__main__":
    asyncio.run(main())
