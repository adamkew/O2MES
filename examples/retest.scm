(plant "轴件质量复核" 3
  (resource "CNC" 1)
  (resource "QA" 1)
  (route "轴件"
    (step "车削" "CNC" 10000)
    (step "尺寸检测" "QA" 5000)
    (state "质量复核")
    (flow "尺寸检测" "fail" "质量复核")
    (flow "质量复核" "返修" "尺寸检测" 1)
    (flow "质量复核" "特采放行" "@done")
    (flow "质量复核" "报废" "@scrap")))
