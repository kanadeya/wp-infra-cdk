import * as cdk from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';

export interface WordPressSiteStackProps extends cdk.StackProps {
  projectName: string;
  siteDomainName: string;
  certificateArn: string;
  repositoryUrl: string;
  cloudFrontPrefixListId: string;
  instanceType: string;
  rootVolumeSizeGiB: number;
  vpcCidr: string;
}

export class WordPressSiteStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: WordPressSiteStackProps) {
    super(scope, id, props);

    const vpc = new ec2.Vpc(this, 'Vpc', {
      ipAddresses: ec2.IpAddresses.cidr(props.vpcCidr),
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [
        {
          name: 'public',
          subnetType: ec2.SubnetType.PUBLIC,
          cidrMask: 24,
        },
      ],
    });

    const instanceRole = new iam.Role(this, 'WordPressInstanceRole', {
      assumedBy: new iam.ServicePrincipal('ec2.amazonaws.com'),
      description: 'Role used by WordPress EC2 instance.',
    });

    instanceRole.addManagedPolicy(
      iam.ManagedPolicy.fromAwsManagedPolicyName('AmazonSSMManagedInstanceCore'),
    );

    instanceRole.addToPolicy(new iam.PolicyStatement({
      actions: [
        'cloudfront:CreateInvalidation',
      ],
      resources: ['*'],
    }));

    const securityGroup = new ec2.SecurityGroup(this, 'WordPressSecurityGroup', {
      vpc,
      allowAllOutbound: true,
      description: 'Allow HTTP only from CloudFront origin-facing managed prefix list.',
    });

    securityGroup.addIngressRule(
      ec2.Peer.prefixList(props.cloudFrontPrefixListId),
      ec2.Port.tcp(80),
      'HTTP from CloudFront only',
    );

    const userData = ec2.UserData.forLinux();
    userData.addCommands(
      'set -eux',
      'dnf update -y',
      'dnf install -y docker git curl',
      'systemctl enable --now docker',
      'mkdir -p /usr/local/lib/docker/cli-plugins',
      'curl -SL https://github.com/docker/compose/releases/download/v2.29.7/docker-compose-linux-x86_64 -o /usr/local/lib/docker/cli-plugins/docker-compose',
      'chmod +x /usr/local/lib/docker/cli-plugins/docker-compose',
      'APP_DIR=/opt/wordpress-site',
      `REPOSITORY_URL='${props.repositoryUrl}'`,
      'if [ ! -d "$APP_DIR/.git" ]; then git clone "$REPOSITORY_URL" "$APP_DIR"; else git -C "$APP_DIR" pull --ff-only; fi',
      'if [ -f "$APP_DIR/.env.example" ] && [ ! -f "$APP_DIR/.env" ]; then cp "$APP_DIR/.env.example" "$APP_DIR/.env"; fi',
      'touch "$APP_DIR/.env"',
      'grep -q "^WORDPRESS_PORT=" "$APP_DIR/.env" && sed -i "s/^WORDPRESS_PORT=.*/WORDPRESS_PORT=80/" "$APP_DIR/.env" || echo "WORDPRESS_PORT=80" >> "$APP_DIR/.env"',
      'docker compose -f "$APP_DIR/docker-compose.yml" --env-file "$APP_DIR/.env" up -d',
    );

    const instance = new ec2.Instance(this, 'WordPressInstance', {
      vpc,
      role: instanceRole,
      securityGroup,
      instanceType: new ec2.InstanceType(props.instanceType),
      machineImage: ec2.MachineImage.latestAmazonLinux2023(),
      vpcSubnets: {
        subnetType: ec2.SubnetType.PUBLIC,
      },
      blockDevices: [
        {
          deviceName: '/dev/xvda',
          volume: ec2.BlockDeviceVolume.ebs(props.rootVolumeSizeGiB, {
            volumeType: ec2.EbsDeviceVolumeType.GP3,
            encrypted: true,
          }),
        },
      ],
      userData,
    });

    const certificate = acm.Certificate.fromCertificateArn(
      this,
      'CloudFrontCertificate',
      props.certificateArn,
    );

    const noCachePolicy = cloudfront.CachePolicy.CACHING_DISABLED;
    const allViewerOriginRequestPolicy = cloudfront.OriginRequestPolicy.ALL_VIEWER;

    const origin = new origins.HttpOrigin(instance.instancePublicDnsName, {
      protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
      httpPort: 80,
    });

    const distribution = new cloudfront.Distribution(this, 'Distribution', {
      certificate,
      domainNames: [props.siteDomainName],
      defaultBehavior: {
        origin,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
        cachedMethods: cloudfront.CachedMethods.CACHE_GET_HEAD_OPTIONS,
        cachePolicy: new cloudfront.CachePolicy(this, 'WordPressPublicCachePolicy', {
          cachePolicyName: `${props.projectName}-public-cache`,
          defaultTtl: cdk.Duration.minutes(10),
          minTtl: cdk.Duration.seconds(0),
          maxTtl: cdk.Duration.hours(1),
          cookieBehavior: cloudfront.CacheCookieBehavior.none(),
          headerBehavior: cloudfront.CacheHeaderBehavior.allowList('CloudFront-Forwarded-Proto'),
          queryStringBehavior: cloudfront.CacheQueryStringBehavior.none(),
          enableAcceptEncodingBrotli: true,
          enableAcceptEncodingGzip: true,
        }),
        originRequestPolicy: cloudfront.OriginRequestPolicy.CORS_CUSTOM_ORIGIN,
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      },
      additionalBehaviors: {
        'wp-admin/*': {
          origin,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: noCachePolicy,
          originRequestPolicy: allViewerOriginRequestPolicy,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        },
        'wp-login.php': {
          origin,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: noCachePolicy,
          originRequestPolicy: allViewerOriginRequestPolicy,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        },
        'wp-json/*': {
          origin,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: noCachePolicy,
          originRequestPolicy: allViewerOriginRequestPolicy,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        },
      },
      defaultRootObject: '',
      enableIpv6: true,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      priceClass: cloudfront.PriceClass.PRICE_CLASS_200,
    });

    cdk.Tags.of(this).add('Project', props.projectName);

    new cdk.CfnOutput(this, 'InstanceId', {
      value: instance.instanceId,
    });

    new cdk.CfnOutput(this, 'InstancePublicDnsName', {
      value: instance.instancePublicDnsName,
    });

    new cdk.CfnOutput(this, 'DistributionId', {
      value: distribution.distributionId,
    });

    new cdk.CfnOutput(this, 'DistributionDomainName', {
      value: distribution.distributionDomainName,
    });
  }
}
