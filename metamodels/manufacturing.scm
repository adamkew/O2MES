;; Positional attributes come before ordered, named child collections.
(metamodel manufacturing 1
  (entity plant "工厂"
    (field name "工厂名称" id)
    (field version "模型版本" (integer 1 2147483647))
    (contains resources resource 1 *)
    (contains routes route 1 *))
  (entity resource "设备资源"
    (field id "资源编号" id)
    (field capacity "并行容量" (integer 1 2147483647)))
  (entity route "工艺路线"
    (field id "路线名称" id)
    (contains steps step 1 *)
    (contains states state 0 *)
    (contains flows flow 0 *))
  (entity step "加工工序"
    (node machine ("complete" "完工") ("fail" "失败" "@done"))
    (field id "工序名称" id)
    (field resource "设备资源" (ref resource))
    (field duration "标准时长" (integer 1 2147483647)))
  (entity state "人工状态"
    (node decision *)
    (field id "状态名称" id))
  (entity flow "状态转换"
    (field from "起点" (ref step state))
    (field event "触发事件" text)
    (field to "目标" (ref step state "@done" "@scrap"))
    (field limit "允许通过次数（0 为不限）" (integer 0 10000) 0)))
