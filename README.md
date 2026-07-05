# WordPress Site Infrastructure

CDKで以下だけを作成します。

- VPC / Public Subnet
- Security Group
- IAM Role for EC2
- EC2
- CloudFront Distribution

AWS Organizations、IAM Identity Center、ACM証明書、DNSレコードは手作業で管理します。

## 前提

CloudFront用のACM証明書は `us-east-1` で手作業発行してください。

EC2のSecurity Groupは、80番ポートをCloudFront origin-facing managed prefix listからのみ許可します。22番と443番は開けません。EC2の操作はSSM Session Managerを使います。

## 初期設定

```bash
cd infra
npm install
```

`cdk.json` にはコミットしてよいプレースホルダーだけを置きます。

```json
{
  "siteDomainName": "www.example.com",
  "certificateArn": "arn:aws:acm:us-east-1:123456789012:certificate/...",
  "repositoryUrl": "https://github.com/your-name/wordpress-site.git",
  "cloudFrontPrefixListId": "pl-xxxxxxxx"
}
```

実環境の値は、デプロイ時にCDK contextとしてコマンドラインから渡してください。

`cloudFrontPrefixListId` はデプロイ先リージョンの AWS managed prefix list `com.amazonaws.global.cloudfront.origin-facing` のIDです。

確認例:

```bash
aws ec2 describe-managed-prefix-lists \
  --region ap-northeast-1 \
  --filters Name=prefix-list-name,Values=com.amazonaws.global.cloudfront.origin-facing \
  --query 'PrefixLists[0].PrefixListId' \
  --output text
```

## デプロイ

初回デプロイ前に、デプロイ先のAWSアカウント・リージョンをCDK bootstrapします。bootstrapを実行していない環境では、CDKのアセット用S3バケットやIAMロールなどが未作成のためデプロイに失敗します。

```bash
npx cdk bootstrap aws://947978601146/ap-northeast-1 \
  -c siteDomainName=www.example.com \
  -c certificateArn=arn:aws:acm:us-east-1:123456789012:certificate/xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx \
  -c repositoryUrl=https://github.com/your-name/wordpress-site.git \
  -c cloudFrontPrefixListId=pl-xxxxxxxx
```

bootstrapは同じAWSアカウント・リージョンに対して基本的に一度だけ実行します。別アカウントや別リージョンへデプロイする場合は、その環境に対して再度実行してください。

まずCloudFormationテンプレートを確認します。

```bash
npm run synth -- \
  -c siteDomainName=www.example.com \
  -c certificateArn=arn:aws:acm:us-east-1:123456789012:certificate/xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx \
  -c repositoryUrl=https://github.com/your-name/wordpress-site.git \
  -c cloudFrontPrefixListId=pl-xxxxxxxx
```

問題なければデプロイします。

```bash
npm run deploy -- \
  -c siteDomainName=www.example.com \
  -c certificateArn=arn:aws:acm:us-east-1:123456789012:certificate/xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx \
  -c repositoryUrl=https://github.com/your-name/wordpress-site.git \
  -c cloudFrontPrefixListId=pl-xxxxxxxx
```

デプロイ後、出力された `DistributionDomainName` に対して、手作業でDNSのAlias/CNAMEを設定してください。

## EC2起動後の動き

UserDataで以下を実行します。

1. Docker / Git / Docker Compose pluginをインストール
2. `repositoryUrl` のリポジトリを `/opt/wordpress-site` にclone
3. `.env.example` から `.env` を作成
4. `WORDPRESS_PORT=80` を設定
5. `docker compose up -d` を実行

## 注意

Elastic IPを使わないため、EC2を停止・起動するとPublic DNS/IPが変わる可能性があります。その場合、CloudFrontのオリジンも更新が必要です。
