import { Card, Statistic, Row, Col, Typography, Space, Button, Badge } from "antd";
import { CheckCircleOutlined, InfoCircleOutlined, ArrowRightOutlined } from "@ant-design/icons";
import { DynamicComponentD } from "./component-d";

const { Title, Paragraph, Text } = Typography;

export function DynamicComponentA() {
  return (
    <div style={{ padding: "24px", maxWidth: 900, margin: "0 auto" }}>
      <Card variant="borderless" style={{ background: "linear-gradient(135deg, #f6ffed 0%, #e6f7ff 100%)", marginBottom: 24, borderRadius: 16 }}>
        <Space direction="vertical" size={12}>
          <Badge status="processing" text={<Text strong style={{ color: "#52c41a" }}>A 组件运行正常 (Active)</Text>} />
          <Title level={2} style={{ margin: 0 }}>欢迎使用 A 组件动态页面</Title>
          <Paragraph type="secondary" style={{ fontSize: 16, margin: 0 }}>
            这是一个通过配置中心动态绑定并渲染的组件页面。您可以在后台随时修改其访问路径与登录权限要求。
          </Paragraph>
        </Space>
      </Card>

      <Row gutter={[16, 16]}>
        <Col xs={24} sm={12}>
          <Card variant="borderless" style={{ borderRadius: 12, boxShadow: "0 1px 2px 0 rgba(0,0,0,0.03)" }}>
            <Statistic title="当前访问状态" value="已授权 / 公开访问" valueStyle={{ color: "#3f8600", fontSize: 20 }} prefix={<CheckCircleOutlined />} />
          </Card>
        </Col>
        <Col xs={24} sm={12}>
          <Card variant="borderless" style={{ borderRadius: 12, boxShadow: "0 1px 2px 0 rgba(0,0,0,0.03)" }}>
            <Statistic title="渲染引擎" value="React 18 + Wouter" valueStyle={{ color: "#1677ff", fontSize: 20 }} prefix={<InfoCircleOutlined />} />
          </Card>
        </Col>
      </Row>
    </div>
  );
}

export function DynamicComponentB() {
  return (
    <div style={{ padding: "24px", maxWidth: 900, margin: "0 auto" }}>
      <Card title="B 组件 - 数据展示看板" variant="borderless" style={{ borderRadius: 16, boxShadow: "0 2px 8px rgba(0,0,0,0.05)" }}>
        <Paragraph>
          这是 B 组件的专属内容区域。通常用于展示多维数据统计、图表预览或交互式小工具。
        </Paragraph>
        <div style={{ padding: 32, background: "#fafafa", borderRadius: 12, textAlign: "center", border: "1px dashed #d9d9d9" }}>
          <Text type="secondary">这里可以放置任意复杂的业务图表或定制化交互组件。</Text>
        </div>
      </Card>
    </div>
  );
}

export function DynamicComponentC() {
  return (
    <div style={{ padding: "24px", maxWidth: 900, margin: "0 auto" }}>
      <Card title="C 组件 - 自定义公告与说明页" variant="borderless" style={{ borderRadius: 16, background: "#fffbe6", borderColor: "#ffe58f" }}>
        <Space direction="vertical" size={16}>
          <Text>本页面由管理员通过配置中心动态挂载。适用于活动专题、帮助文档或团队公告发布。</Text>
          <Button type="primary" icon={<ArrowRightOutlined />} href="/">
            返回首页
          </Button>
        </Space>
      </Card>
    </div>
  );
}

export function renderDynamicComponent(name: string) {
  switch (name) {
    case "ComponentA":
      return <DynamicComponentA />;
    case "ComponentB":
      return <DynamicComponentB />;
    case "ComponentC":
      return <DynamicComponentC />;
    case "ComponentD":
      return <DynamicComponentD />;
    default:
      return (
        <div style={{ padding: 48, textAlign: "center" }}>
          <Title level={3}>未找到对应的组件: {name}</Title>
          <Paragraph type="secondary">请检查配置中心中绑定的组件名称是否正确。</Paragraph>
        </div>
      );
  }
}
