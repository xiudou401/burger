# Backend pause recovery notes

Recorded on 2026-12-03 (Australia/Sydney). No database or secret values are stored here.

Historical pause outcome (2026-12-03): ECS desired/running/pending counts were all zero; ALB was absent; its managed Elastic IP addresses were released automatically; GitHub `deploy.yml` was `disabled_manually`. Target group, ECS service, CloudFront and persistent data were preserved.

## Restoration on 2026-12-13

The ALB was recreated with the preserved network configuration and HTTP listener. CloudFront API origin was updated using the latest configuration ETag and completed deployment; ECS desired/running/pending counts were verified as 1/1/0, with a healthy target. GitHub `deploy.yml` was re-enabled and verified as `active`.

- New ALB ARN: `arn:aws:elasticloadbalancing:ap-southeast-2:654654367739:loadbalancer/app/burger-club-alb/f68d5571b3b147af`.
- New API origin: `burger-club-alb-1598265425.ap-southeast-2.elb.amazonaws.com`.
- Existing target group, task definition, certificates, aliases and persistent data were retained.
- Verified HTTP 200 for the official storefront, `/api/health`, `/api/menu-items?page=1&limit=2` (42 total menu items), and the Socket.IO Engine.IO polling handshake.
- These checks do not validate authenticated login, a complete WebSocket connection, Stripe payment/webhook delivery, or email delivery. Recheck those flows manually and review any Stripe payments submitted while the backend was paused.

## Paused again on 2026-12-29

At the owner's request, the same cost-saving pause was applied again. Verified:

- GitHub `Deploy AWS` workflow is `disabled_manually`; no deployment was active.
- ECS service desired/running/pending counts are `0/0/0`.
- Latest preserved task definition is `burger-club-api:139`; restore desired count to `1`.
- ALB `burger-club-alb` (`f68d5571b3b147af`) was deleted. Its network interfaces disappeared and the final regional Elastic IP list was empty.
- No application autoscaling target exists for this ECS service.
- The target group, ECS service/network configuration, CloudFront, S3, ECR, secrets and database were not deleted or changed.
- CloudFront still references the deleted ALB DNS name; replace only that API origin with the newly created ALB DNS name when restoring.

This stops the identified backend compute, ALB and associated public-IP costs,
not every AWS charge. Retained storage, secrets, DNS and traffic can still incur
charges. Menu APIs, authentication, ordering, webhooks, reconciliation and Outbox
processing are unavailable while paused. Existing Stripe checkout links are not
automatically expired; reconcile payments when restoring.

Use the resume procedure below and revision `139` rather than the older
pre-pause revision listed in the historical resource inventory.

## Resources to preserve

- Region: `ap-southeast-2`; account: `654654367739`.
- ECS cluster/service: `burger-club-cluster` / `burger-club-api-service`.
- Task definition before pause: `burger-club-api:137`; desired count: `1`.
- Target group: `arn:aws:elasticloadbalancing:ap-southeast-2:654654367739:targetgroup/burger-club-api-tg/9c44da4b473b656f`.
- Container: `burger-club-api`, port `5001`.
- ALB name: `burger-club-alb`, internet-facing, IPv4, application.
- VPC: `vpc-0d194471121b99d62`; ALB security group: `sg-0dbafda106ccc9ca5`.
- ALB subnets: `subnet-06dbcdc151aa97f15`, `subnet-09d59526c86dbfd18`, `subnet-0d0b42244e24fef3c`.
- Listener: HTTP port 80, default forward to the preserved target group; no extra listener rules.
- ALB idle timeout: 60 seconds; other attributes were defaults, deletion protection disabled.
- ECS security group: `sg-0e94c5aba6ef8d6dc`; public IP enabled; same three subnets.
- No ECS application autoscaling targets were present.
- Frontend/API CloudFront distribution: `E2NJO3MTM48Z0J`.
- API origin ID: `burger-club-api-alb-origin`; protocol: `http-only`, port 80.
- Previous origin: `burger-club-alb-1437812063.ap-southeast-2.elb.amazonaws.com`.
- HTTPS certificate, aliases, DNS, S3, images distribution, ECR, secrets and database should remain unchanged.

## Resume

1. Recreate the ALB with the name, security group and subnets above.
2. Create HTTP port 80 listener forwarding to the preserved target group.
3. Fetch the latest CloudFront configuration and ETag. Change only the API origin domain to the new ALB DNS name, preserving all other settings. Submit using that ETag and wait for deployment.
4. Set the existing ECS service desired count to 1 and wait for stability and healthy targets.
5. Verify API health, login, menu loading, Stripe test payment/webhook and background processing.
6. Re-enable deployment workflow if it was disabled during the pause.

Do not assume the old ALB DNS name is reusable. Keep the target group and ECS load balancer association. Pausing the backend also stops reconciliation and Outbox workers; existing Stripe checkout links may still accept payment, and webhook delivery will be unavailable until recovery. Review Stripe payments on resumption.

The frontend shell and image assets can remain reachable, but dynamic menus, login and ordering require the backend. The two associated Elastic IPs were confirmed to belong to the deleted ALB and AWS released them automatically; the final regional address list was empty.
