(metamodel factory 2
  (entity factory "制造工厂"
    (field name "工厂" id)
    (field version "模型版本" (integer 1 2147483647))
    (contains places place 1 *)
    (contains shifts shift 1 *)
    (contains pools pool 1 *)
    (contains assets asset 1 *)
    (contains parts part 1 *)
    (contains recipes recipe 1 *)
    (contains stocks stock 0 *))
  (entity place "组织及库位"
    (field id "名称" id)
    (field kind "类型" (ref "shop" "line" "station" "store" "bin"))
    (field parent "上级" (ref place "@factory")))
  (entity shift "周期班次"
    (field id "班次" id)
    (field period "周期 ms" (integer 1 2147483647))
    (field start "起点 ms" (integer 0 2147483647))
    (field duration "在岗 ms" (integer 1 2147483647)))
  (entity pool "能力组"
    (field id "能力" id)
    (field kind "资源类型" (ref "machine" "skill" "fixture" "tool")))
  (entity asset "独占资源"
    (field id "编号" id)
    (field pool "能力" (ref pool))
    (field place "位置" (ref place))
    (field shift "工作日历" (ref shift)))
  (entity part "物料与产品"
    (field id "编码" id)
    (field label "名称" text)
    (field unit "单位" text)
    (field kind "类别" (ref "buy" "make" "finish"))
    (field bin "库位" (ref place))
    (field lot "转移批量" (integer 1 1000000))
    (contains bom need 0 *))
  (entity need "单位用量"
    (field part "子件" (ref part))
    (field qty "数量" (integer 1 1000000)))
  (entity recipe "工艺版本"
    (field id "工艺版本号" id)
    (field part "产出" (ref part))
    (contains steps op 1 *))
  (entity op "制造工序"
    (field id "名称" id)
    (field kind "行为" (ref "run" "first" "heat" "inspect" "test" "pack"))
    (field setup "准备 ms" (integer 0 2147483647))
    (field cycle "单件或炉次 ms" (integer 1 2147483647))
    (field capacity "单次最大件数" (integer 1 1000000))
    (field rework "不合格回退" (ref op "-"))
    (field limit "允许返工次数" (integer 0 100))
    (contains requires require 2 4))
  (entity require "联合占用"
    (field pool "能力" (ref pool)))
  (entity stock "期初合格库存"
    (field id "物料批号" id)
    (field part "物料" (ref part))
    (field qty "数量" (integer 1 1000000000))))
