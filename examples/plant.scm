(plant "精密加工单元" 1
  (resource "CNC" 1)
  (resource "QA" 1)
  (route "shaft"
    (step "turn" "CNC" 10000)
    (step "inspect" "QA" 6000))
  (route "sleeve"
    (step "bore" "CNC" 4000)
    (step "inspect" "QA" 3000)))
