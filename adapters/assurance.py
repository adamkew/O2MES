"""Render native MES task contracts; no parallel lifecycle in the gateway."""
from policy import OPERATIONS


def assurance_tasks(card, status, actor, role, field, number):
    flow = (status.get('operations') or {}).get('assurance')
    if not flow or role == 'manager':
        return
    for task in flow['tasks']:
        if actor not in task['actors']:
            continue
        args = []
        for value in task['arguments']:
            if value == '@actor':
                args.append(actor)
            elif isinstance(value, dict):
                if value['type'] == 'number':
                    args.append(number(value['label'], value['min'], value['max']))
                else:
                    choices = {x: x for x in value['options']} if value['type'] == 'choice' else None
                    args.append(field(value['label'], choices))
            else:
                args.append(value)
        section = {'quality': '检验', 'maintenance': '维修', 'production': '派工'}[task['area']]
        if task['area'] not in OPERATIONS['roles'].get(role, {}).get('areas', []):
            section = '流程'
        card(section, task['title'], '依据当前业务状态与最新凭据办理，MES 复核资格、独立性与实际证据。')(
            task['title'], task['command'], *args)
