import { fileURLToPath } from "node:url";
import {
  App, CfnOutput, CfnParameter, Duration, RemovalPolicy, Stack, Tags,
  aws_certificatemanager as acm, aws_cloudwatch as cloudwatch, aws_ec2 as ec2,
  aws_ecr_assets as assets, aws_ecs as ecs, aws_elasticloadbalancingv2 as elbv2,
  aws_logs as logs, aws_secretsmanager as secretsmanager,
} from "aws-cdk-lib";

const region = "ap-south-1";
const env = { account: process.env.CDK_DEFAULT_ACCOUNT, region };
const app = new App();
const network = new Stack(app, "UmonNetwork", { env });
const backend = new Stack(app, "UmonBackend", { env });
Tags.of(app).add("Application", "Umon");

const egressIp = new ec2.CfnEIP(network, "OutboundAddress", { domain: "vpc" });
const vpc = new ec2.Vpc(network, "Vpc", {
  maxAzs: 2,
  natGateways: 1,
  natGatewayProvider: ec2.NatProvider.gateway({ eipAllocationIds: [egressIp.attrAllocationId] }),
  subnetConfiguration: [
    { name: "Ingress", subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
    { name: "Application", subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS, cidrMask: 24 },
  ],
});
new CfnOutput(network, "MongoDbEgressAddress", {
  value: egressIp.attrPublicIp,
  description: "Allow this address as a /32 in the MongoDB Atlas project",
});

function input(name, description, options = {}) {
  return new CfnParameter(backend, name, {
    type: "String", description, ...options,
  }).valueAsString;
}

const backendDomain = input("BackendDomain", "Public DNS name for API and MCP, without a scheme", {
  allowedPattern: "[A-Za-z0-9]+[A-Za-z0-9.-]*\\.[A-Za-z0-9]+",
});
const frontendOrigin = input("FrontendOrigin", "Exact HTTPS origin of the Amplify app", {
  allowedPattern: "https://[A-Za-z0-9.-]+",
});
const certificateArn = input("CertificateArn", "Issued ACM certificate for BackendDomain in ap-south-1");
const runtimeSecretArn = input("RuntimeSecretArn", "Full ARN of the backend JSON secret in ap-south-1", {
  noEcho: true,
});
const clerkIssuer = input("ClerkIssuer", "Clerk issuer URL, matching the iss claim");
const clerkJwksUrl = input("ClerkJwksUrl", "HTTPS Clerk JWKS URL");
const adminIds = input("AdminClerkUserIds", "Comma-separated Clerk user IDs with store admin access", {
  default: "",
});
const mongoDb = input("MongoDb", "Name of the existing Atlas database", { default: "umon" });
const groqModel = input("GroqModel", "Groq model supporting strict JSON schema", {
  default: "openai/gpt-oss-20b",
});
const baseUrl = `https://${backendDomain}`;

const runtimeSecret = secretsmanager.Secret.fromSecretCompleteArn(backend, "RuntimeSecret", runtimeSecretArn);
const secretValue = (key) => ecs.Secret.fromSecretsManager(runtimeSecret, key);
const payments = {
  RAZORPAY_KEY_ID: secretValue("RAZORPAY_KEY_ID"),
  RAZORPAY_KEY_SECRET: secretValue("RAZORPAY_KEY_SECRET"),
};
const sharedEnvironment = {
  ENVIRONMENT: "production",
  MONGODB_DB: mongoDb,
  CLERK_ISSUER: clerkIssuer,
  CLERK_JWKS_URL: clerkJwksUrl,
  CLERK_AUTHORIZED_PARTY: frontendOrigin,
  MCP_PUBLIC_URL: baseUrl,
  UMON_FRONTEND_URL: frontendOrigin,
};

const cluster = new ecs.Cluster(backend, "Cluster", { vpc });
const image = new assets.DockerImageAsset(backend, "BackendImage", {
  directory: fileURLToPath(new URL("../../backend/", import.meta.url)),
  platform: assets.Platform.LINUX_AMD64,
});
const task = new ecs.FargateTaskDefinition(backend, "Task", {
  cpu: 1024,
  memoryLimitMiB: 2048,
  runtimePlatform: { cpuArchitecture: ecs.CpuArchitecture.X86_64, operatingSystemFamily: ecs.OperatingSystemFamily.LINUX },
});
const logGroup = new logs.LogGroup(backend, "ServiceLogs", {
  retention: logs.RetentionDays.ONE_MONTH,
  removalPolicy: RemovalPolicy.RETAIN,
});
function health(port, path) {
  return {
    command: ["CMD", "python", "-c",
      `import urllib.request; urllib.request.urlopen('http://127.0.0.1:${port}${path}', timeout=3).close()`],
    interval: Duration.seconds(30),
    timeout: Duration.seconds(5),
    retries: 3,
    startPeriod: Duration.seconds(60),
  };
}

const mcp = task.addContainer("Mcp", {
  image: ecs.ContainerImage.fromDockerImageAsset(image),
  command: ["python", "-m", "app.mcp"],
  environment: { ...sharedEnvironment, PORT: "8002", HOST: "0.0.0.0" },
  secrets: { MONGODB_URI: secretValue("MONGODB_URI"), ...payments },
  portMappings: [{ containerPort: 8002 }],
  healthCheck: health(8002, "/health"),
  logging: ecs.LogDrivers.awsLogs({ logGroup, streamPrefix: "mcp" }),
});
const api = task.addContainer("Api", {
  image: ecs.ContainerImage.fromDockerImageAsset(image),
  environment: {
    ...sharedEnvironment, ADMIN_CLERK_USER_IDS: adminIds, GROQ_MODEL: groqModel,
    STORE_MCP_URL: "http://127.0.0.1:8002/mcp",
  },
  secrets: {
    MONGODB_URI: secretValue("MONGODB_URI"), ...payments, GROQ_API_KEY: secretValue("GROQ_API_KEY"),
    RAZORPAY_WEBHOOK_SECRET: secretValue("RAZORPAY_WEBHOOK_SECRET"),
  },
  portMappings: [{ containerPort: 8001 }],
  healthCheck: health(8001, "/api/health"),
  logging: ecs.LogDrivers.awsLogs({ logGroup, streamPrefix: "api" }),
});
api.addContainerDependencies({ container: mcp, condition: ecs.ContainerDependencyCondition.HEALTHY });

const ingress = new elbv2.ApplicationLoadBalancer(backend, "PublicIngress", {
  vpc, internetFacing: true, idleTimeout: Duration.seconds(180),
  dropInvalidHeaderFields: true,
});
const tls = ingress.addListener("Https", {
  port: 443,
  certificates: [acm.Certificate.fromCertificateArn(backend, "BackendTls", certificateArn)],
  sslPolicy: elbv2.SslPolicy.RECOMMENDED_TLS,
  defaultAction: elbv2.ListenerAction.fixedResponse(404, { messageBody: "Not found" }),
});
ingress.addRedirect({ sourcePort: 80, targetPort: 443 });
const taskSecurityGroup = new ec2.SecurityGroup(backend, "TaskSecurityGroup", { vpc });
for (const port of [8001, 8002]) {
  taskSecurityGroup.connections.allowFrom(ingress, ec2.Port.tcp(port));
}

const service = new ecs.FargateService(backend, "Service", {
  cluster, taskDefinition: task,
  vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
  securityGroups: [taskSecurityGroup],
  assignPublicIp: false,
  desiredCount: 1,
  // Streamable HTTP sessions live in the MCP process. Keep one task across deployments.
  maxHealthyPercent: 100,
  minHealthyPercent: 0,
  platformVersion: ecs.FargatePlatformVersion.VERSION1_4,
  circuitBreaker: { rollback: true },
  healthCheckGracePeriod: Duration.seconds(150),
});

function attachTarget(name, container, port, path, priority, patterns) {
  const group = new elbv2.ApplicationTargetGroup(backend, name, {
    vpc, port, protocol: elbv2.ApplicationProtocol.HTTP, targetType: elbv2.TargetType.IP,
    healthCheck: { path, healthyHttpCodes: "200" },
    deregistrationDelay: Duration.seconds(30),
  });
  tls.addTargetGroups(`${name}Route`, {
    priority,
    conditions: [
      elbv2.ListenerCondition.hostHeaders([backendDomain]),
      elbv2.ListenerCondition.pathPatterns(patterns),
    ],
    targetGroups: [group],
  });
  group.addTarget(service.loadBalancerTarget({ containerName: container.containerName, containerPort: port }));
  return group;
}

attachTarget("ApiTargets", api, 8001, "/api/health", 10, ["/api/*"]);
const mcpTargets = attachTarget("McpTargets", mcp, 8002, "/health", 20, [
  "/mcp", "/mcp/", "/oauth/*", "/.well-known/*",
]);
tls.addTargetGroups("McpHealthRoute", {
  priority: 30,
  conditions: [
    elbv2.ListenerCondition.hostHeaders([backendDomain]),
    elbv2.ListenerCondition.pathPatterns(["/", "/health", "/assets/image-proxy"]),
  ],
  targetGroups: [mcpTargets],
});
new cloudwatch.Alarm(backend, "BackendServerErrors", {
  metric: ingress.metrics.httpCodeTarget(elbv2.HttpCodeTarget.TARGET_5XX_COUNT, {
    statistic: "Sum", period: Duration.minutes(5),
  }),
  threshold: 5, evaluationPeriods: 2, treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
});

new CfnOutput(backend, "LoadBalancerDns", { value: ingress.loadBalancerDnsName });
new CfnOutput(backend, "ApiBaseUrl", { value: `${baseUrl}/api` });
new CfnOutput(backend, "McpBaseUrl", { value: baseUrl });
new CfnOutput(backend, "McpEndpoint", { value: `${baseUrl}/mcp` });
new CfnOutput(backend, "ServiceLogGroup", { value: logGroup.logGroupName });
new CfnOutput(backend, "ClusterName", { value: cluster.clusterName });
new CfnOutput(backend, "ServiceName", { value: service.serviceName });

export { backend, network };
