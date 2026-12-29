import assert from "node:assert/strict";
import { test } from "node:test";
import { Template } from "aws-cdk-lib/assertions";
import { backend, network } from "./app.mjs";

test("the private task exposes distinct API and MCP targets and keeps one MCP process", () => {
  const template = Template.fromStack(backend);
  template.resourceCountIs("AWS::ECS::Service", 1);
  const service = Object.values(template.findResources("AWS::ECS::Service"))[0].Properties;
  assert.equal(service.DesiredCount, 1);
  assert.equal(service.DeploymentConfiguration.MaximumPercent, 100);
  assert.equal(service.DeploymentConfiguration.MinimumHealthyPercent, 0);
  assert.equal(service.NetworkConfiguration.AwsvpcConfiguration.AssignPublicIp, "DISABLED");
  assert.deepEqual(
    service.LoadBalancers.map(({ ContainerName, ContainerPort }) => [ContainerName, ContainerPort]).sort(),
    [["Api", 8001], ["Mcp", 8002]],
  );
  template.hasResourceProperties("AWS::ElasticLoadBalancingV2::Listener", { Port: 443, Protocol: "HTTPS" });
  const ingress = Object.values(template.findResources("AWS::ElasticLoadBalancingV2::ListenerRule"));
  for (const { Properties } of ingress) {
    const matches = Properties.Conditions.reduce((sum, condition) => sum
      + (condition.HostHeaderConfig?.Values.length ?? condition.PathPatternConfig?.Values.length ?? 0), 0);
    assert.ok(matches <= 5, "ALB has a five match-evaluation limit per rule");
  }
});

test("shared cart calls stay on loopback and credentials are injected as ECS secrets", () => {
  const template = Template.fromStack(backend);
  const task = Object.values(template.findResources("AWS::ECS::TaskDefinition"))[0].Properties;
  const api = task.ContainerDefinitions.find(({ Name }) => Name === "Api");
  const mcp = task.ContainerDefinitions.find(({ Name }) => Name === "Mcp");
  assert.ok(api.Environment.some(({ Name, Value }) =>
    Name === "STORE_MCP_URL" && Value === "http://127.0.0.1:8002/mcp"));
  for (const container of [api, mcp]) {
    assert.ok(container.Secrets.some(({ Name }) => Name === "MONGODB_URI"));
    assert.ok(!container.Environment.some(({ Name }) => Name === "MONGODB_URI"));
  }
  assert.ok(api.Secrets.some(({ Name }) => Name === "GROQ_API_KEY"));
  assert.ok(!mcp.Secrets.some(({ Name }) => Name === "GROQ_API_KEY"));
});

test("outbound database access has a single stable address", () => {
  const template = Template.fromStack(network);
  template.resourceCountIs("AWS::EC2::NatGateway", 1);
  template.resourceCountIs("AWS::EC2::EIP", 1);
  template.hasOutput("MongoDbEgressAddress", {});
});
