import { WorkbenchHome } from '@/ui/components/WorkbenchHome';

/**
 * 工作台是产品入口，不是导入页的跳转。
 *
 * 有数据时它变成「继续处理」：主按钮按真实 store 状态指向审阅、检查或报告；
 * 没有数据时才回到首次进入的 hero。首页不保存自己的进度副本。
 */
export default function HomePage() {
  return <WorkbenchHome />;
}
