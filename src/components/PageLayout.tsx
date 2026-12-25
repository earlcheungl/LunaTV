'use client';

interface PageLayoutProps {
  children: React.ReactNode;
}

const PageLayout = ({ children }: PageLayoutProps) => {
  // 导航栏由全局 NavigationShell 负责，这里只输出页面内容
  // translate="no" 阻止浏览器翻译插件修改 DOM 导致 React reconciler 崩溃
  return <div translate="no">{children}</div>;
};

export default PageLayout;
