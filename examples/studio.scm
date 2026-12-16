(plant "精密加工单元" 1
  (resource "CNC-01" 1)
  (resource "VMC-02" 1)
  (resource "CMM-01" 1)
  (resource "ROBOT-01" 1)
  (route "传动轴加工"
    (step "数控车削" "CNC-01" 12000)
    (step "精密铣削" "VMC-02" 18000)
    (step "尺寸检测" "CMM-01" 10000)
    (step "机械臂装配" "ROBOT-01" 14000))
  (route "轴套加工"
    (step "内孔车削" "CNC-01" 16000)
    (step "孔径检测" "CMM-01" 12000)
    (step "轴套装配" "ROBOT-01" 12000))
  (route "法兰盘加工"
    (step "端面铣削" "VMC-02" 15000)
    (step "平面度检测" "CMM-01" 10000)
    (step "法兰装配" "ROBOT-01" 16000)))
