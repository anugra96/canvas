# Set these before terraform apply:
#   vpc_id
#   private_subnet_ids
#   public_subnet_ids
#   checkout_api_image
#   billing_service_image
#   queue_worker_image
#   stripe_url
#   checkout_api_certificate_arn

terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

provider "aws" {
  region = var.region
}

variable "region" {
  description = "AWS region for the deployment."
  type        = string
  default     = "us-east-1"
}

variable "name_prefix" {
  description = "Prefix for account-wide names in this export."
  type        = string
  default     = "payments-platform"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,19}$", var.name_prefix))
    error_message = "Use 1-20 lower-case letters, digits, or dashes, starting with a letter."
  }
}

variable "vpc_id" {
  description = "VPC for the deployed resources. It needs DNS support and DNS hostnames for service discovery."
  type        = string
}

variable "private_subnet_ids" {
  description = "Private subnets for ECS tasks, databases, and VPC Lambdas. They need outbound access to AWS APIs (a NAT gateway or VPC endpoints) for SQS, S3, Secrets Manager, and ECR."
  type        = list(string)
}

variable "public_subnet_ids" {
  description = "Public subnets for internet-facing load balancers."
  type        = list(string)
}

variable "checkout_api_image" {
  description = "Container image for Checkout API."
  type        = string
}

variable "billing_service_image" {
  description = "Container image for Billing Service."
  type        = string
}

variable "queue_worker_image" {
  description = "Container image for Queue Worker."
  type        = string
}

variable "stripe_url" {
  description = "URL for the Stripe external dependency."
  type        = string
}

variable "checkout_api_certificate_arn" {
  description = "HTTPS certificate ARN for Checkout API."
  type        = string
}

variable "checkout_api_health_check_path" {
  description = "Health check path for Checkout API."
  type        = string
  default     = "/health"
}

locals {
  tags = {
    Canvas = "Payments platform"
  }
}

resource "aws_ecs_cluster" "main" {
  name = var.name_prefix

  tags = local.tags
}

resource "aws_iam_role" "task_execution" {
  name = "${var.name_prefix}-task-execution"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Action = "sts:AssumeRole"
        Effect = "Allow"
        Principal = {
          Service = "ecs-tasks.amazonaws.com"
        }
      },
    ]
  })

  tags = local.tags
}

resource "aws_iam_role_policy_attachment" "task_execution" {
  role       = aws_iam_role.task_execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_ecr_repository" "checkout_api" {
  name                 = "${var.name_prefix}/checkout-api"
  image_tag_mutability = "MUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }

  tags = merge(local.tags, { System = "Checkout API" })
}

resource "aws_cloudwatch_log_group" "checkout_api" {
  name              = "/ecs/${var.name_prefix}-checkout-api"
  retention_in_days = 14

  tags = merge(local.tags, { System = "Checkout API" })
}

resource "aws_iam_role" "checkout_api_task" {
  name = "${var.name_prefix}-checkout-api-task"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Action = "sts:AssumeRole"
        Effect = "Allow"
        Principal = {
          Service = "ecs-tasks.amazonaws.com"
        }
      },
    ]
  })

  tags = merge(local.tags, { System = "Checkout API" })
}

resource "aws_security_group" "checkout_api" {
  name        = "${var.name_prefix}-checkout-api"
  description = "Security group for Checkout API."
  vpc_id      = var.vpc_id

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = merge(local.tags, { System = "Checkout API" })
}

resource "aws_ecs_task_definition" "checkout_api" {
  family                   = "checkout_api"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = "256"
  memory                   = "512"
  execution_role_arn       = aws_iam_role.task_execution.arn
  task_role_arn            = aws_iam_role.checkout_api_task.arn
  container_definitions = jsonencode([
    {
      name      = "checkout_api"
      image     = var.checkout_api_image
      essential = true
      portMappings = [
        {
          containerPort = 8080
          protocol      = "tcp"
        },
      ]
      environment = [
        {
          name  = "ORDERS_DB_HOST"
          value = aws_db_instance.orders_db.address
        },
        {
          name  = "ORDERS_DB_SECRET_ARN"
          value = aws_db_instance.orders_db.master_user_secret[0].secret_arn
        },
      ]
      logConfiguration = {
        logDriver = "awslogs"
        options = {
          "awslogs-group"         = aws_cloudwatch_log_group.checkout_api.name
          "awslogs-region"        = var.region
          "awslogs-stream-prefix" = "ecs"
        }
      }
    },
  ])

  tags = merge(local.tags, { System = "Checkout API" })
}

resource "aws_ecs_service" "checkout_api" {
  name            = "${var.name_prefix}-checkout-api"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.checkout_api.arn
  desired_count   = 1
  launch_type     = "FARGATE"

  network_configuration {
    subnets          = var.private_subnet_ids
    security_groups  = [aws_security_group.checkout_api.id]
    assign_public_ip = false
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.checkout_api_tg.arn
    container_name   = "checkout_api"
    container_port   = 8080
  }

  health_check_grace_period_seconds = 60
  depends_on                        = [aws_lb_listener.checkout_api_https]

  tags = merge(local.tags, { System = "Checkout API" })
}

resource "aws_ecr_repository" "billing_service" {
  name                 = "${var.name_prefix}/billing-service"
  image_tag_mutability = "MUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }

  tags = merge(local.tags, { System = "Billing Service", Team = "Payments team" })
}

resource "aws_cloudwatch_log_group" "billing_service" {
  name              = "/ecs/${var.name_prefix}-billing-service"
  retention_in_days = 14

  tags = merge(local.tags, { System = "Billing Service", Team = "Payments team" })
}

resource "aws_iam_role" "billing_service_task" {
  name = "${var.name_prefix}-billing-service-task"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Action = "sts:AssumeRole"
        Effect = "Allow"
        Principal = {
          Service = "ecs-tasks.amazonaws.com"
        }
      },
    ]
  })

  tags = merge(local.tags, { System = "Billing Service", Team = "Payments team" })
}

resource "aws_security_group" "billing_service" {
  name        = "${var.name_prefix}-billing-service"
  description = "Security group for Billing Service."
  vpc_id      = var.vpc_id

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = merge(local.tags, { System = "Billing Service", Team = "Payments team" })
}

resource "aws_ecs_task_definition" "billing_service" {
  family                   = "billing_service"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = "256"
  memory                   = "512"
  execution_role_arn       = aws_iam_role.task_execution.arn
  task_role_arn            = aws_iam_role.billing_service_task.arn
  container_definitions = jsonencode([
    {
      name      = "billing_service"
      image     = var.billing_service_image
      essential = true
      portMappings = [
        {
          containerPort = 8080
          protocol      = "tcp"
        },
      ]
      environment = [
        {
          name  = "EVENTS_QUEUE_QUEUE_URL"
          value = aws_sqs_queue.events_queue.url
        },
        {
          name  = "RECEIPTS_BUCKET_BUCKET"
          value = aws_s3_bucket.receipts_bucket.bucket
        },
        {
          name  = "STRIPE_URL"
          value = var.stripe_url
        },
      ]
      logConfiguration = {
        logDriver = "awslogs"
        options = {
          "awslogs-group"         = aws_cloudwatch_log_group.billing_service.name
          "awslogs-region"        = var.region
          "awslogs-stream-prefix" = "ecs"
        }
      }
    },
  ])

  tags = merge(local.tags, { System = "Billing Service", Team = "Payments team" })
}

resource "aws_ecs_service" "billing_service" {
  name            = "${var.name_prefix}-billing-service"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.billing_service.arn
  desired_count   = 1
  launch_type     = "FARGATE"

  network_configuration {
    subnets          = var.private_subnet_ids
    security_groups  = [aws_security_group.billing_service.id]
    assign_public_ip = false
  }

  tags = merge(local.tags, { System = "Billing Service", Team = "Payments team" })
}

resource "aws_db_subnet_group" "orders_db" {
  name       = "${var.name_prefix}-orders-db"
  subnet_ids = var.private_subnet_ids

  tags = merge(local.tags, { System = "Orders DB" })
}

resource "aws_security_group" "orders_db" {
  name        = "${var.name_prefix}-orders-db"
  description = "Security group for Orders DB."
  vpc_id      = var.vpc_id

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = merge(local.tags, { System = "Orders DB" })
}

resource "aws_db_instance" "orders_db" {
  identifier                  = "${var.name_prefix}-orders-db"
  engine                      = "postgres"
  instance_class              = "db.t4g.micro"
  allocated_storage           = 20
  storage_type                = "gp3"
  storage_encrypted           = true
  db_name                     = "canvas"
  username                    = "canvas"
  manage_master_user_password = true
  db_subnet_group_name        = aws_db_subnet_group.orders_db.name
  vpc_security_group_ids      = [aws_security_group.orders_db.id]
  publicly_accessible         = false
  deletion_protection         = true
  skip_final_snapshot         = false
  final_snapshot_identifier   = "${var.name_prefix}-orders-db-final"

  tags = merge(local.tags, { System = "Orders DB" })
}

resource "aws_sqs_queue" "events_queue_dlq" {
  name                      = "${var.name_prefix}-events-queue-dlq"
  message_retention_seconds = 1209600
  sqs_managed_sse_enabled   = true

  tags = merge(local.tags, { System = "Events Queue" })
}

resource "aws_sqs_queue" "events_queue" {
  name                      = "${var.name_prefix}-events-queue"
  message_retention_seconds = 345600
  sqs_managed_sse_enabled   = true
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.events_queue_dlq.arn
    maxReceiveCount     = 5
  })

  tags = merge(local.tags, { System = "Events Queue" })
}

resource "aws_ecr_repository" "queue_worker" {
  name                 = "${var.name_prefix}/queue-worker"
  image_tag_mutability = "MUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }

  tags = merge(local.tags, { System = "Queue Worker" })
}

resource "aws_cloudwatch_log_group" "queue_worker" {
  name              = "/ecs/${var.name_prefix}-queue-worker"
  retention_in_days = 14

  tags = merge(local.tags, { System = "Queue Worker" })
}

resource "aws_iam_role" "queue_worker_task" {
  name = "${var.name_prefix}-queue-worker-task"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Action = "sts:AssumeRole"
        Effect = "Allow"
        Principal = {
          Service = "ecs-tasks.amazonaws.com"
        }
      },
    ]
  })

  tags = merge(local.tags, { System = "Queue Worker" })
}

resource "aws_security_group" "queue_worker" {
  name        = "${var.name_prefix}-queue-worker"
  description = "Security group for Queue Worker."
  vpc_id      = var.vpc_id

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = merge(local.tags, { System = "Queue Worker" })
}

resource "aws_ecs_task_definition" "queue_worker" {
  family                   = "queue_worker"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = "256"
  memory                   = "512"
  execution_role_arn       = aws_iam_role.task_execution.arn
  task_role_arn            = aws_iam_role.queue_worker_task.arn
  container_definitions = jsonencode([
    {
      name      = "queue_worker"
      image     = var.queue_worker_image
      essential = true
      environment = [
        {
          name  = "EVENTS_QUEUE_QUEUE_URL"
          value = aws_sqs_queue.events_queue.url
        },
      ]
      logConfiguration = {
        logDriver = "awslogs"
        options = {
          "awslogs-group"         = aws_cloudwatch_log_group.queue_worker.name
          "awslogs-region"        = var.region
          "awslogs-stream-prefix" = "ecs"
        }
      }
    },
  ])

  tags = merge(local.tags, { System = "Queue Worker" })
}

resource "aws_ecs_service" "queue_worker" {
  name            = "${var.name_prefix}-queue-worker"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.queue_worker.arn
  desired_count   = 1
  launch_type     = "FARGATE"

  network_configuration {
    subnets          = var.private_subnet_ids
    security_groups  = [aws_security_group.queue_worker.id]
    assign_public_ip = false
  }

  tags = merge(local.tags, { System = "Queue Worker" })
}

resource "aws_s3_bucket" "receipts_bucket" {
  bucket_prefix = "${var.name_prefix}-receipts-bucket-"

  tags = merge(local.tags, { System = "Receipts Bucket" })
}

resource "aws_s3_bucket_public_access_block" "receipts_bucket" {
  bucket                  = aws_s3_bucket.receipts_bucket.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "receipts_bucket" {
  bucket = aws_s3_bucket.receipts_bucket.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_versioning" "receipts_bucket" {
  bucket = aws_s3_bucket.receipts_bucket.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_security_group" "checkout_api_alb" {
  name        = "${var.name_prefix}-checkout-api-alb"
  description = "Load balancer security group for Checkout API."
  vpc_id      = var.vpc_id

  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  ingress {
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = merge(local.tags, { System = "Checkout API" })
}

resource "aws_lb" "checkout_api_alb" {
  load_balancer_type         = "application"
  security_groups            = [aws_security_group.checkout_api_alb.id]
  subnets                    = var.public_subnet_ids
  drop_invalid_header_fields = true

  tags = merge(local.tags, { Name = "${var.name_prefix}-checkout-api", System = "Checkout API" })
}

resource "aws_lb_target_group" "checkout_api_tg" {
  port        = 8080
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = var.vpc_id

  health_check {
    path    = var.checkout_api_health_check_path
    matcher = "200-399"
  }

  tags = merge(local.tags, { Name = "${var.name_prefix}-checkout-api-tg", System = "Checkout API" })
}

resource "aws_lb_listener" "checkout_api_https" {
  load_balancer_arn = aws_lb.checkout_api_alb.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = var.checkout_api_certificate_arn

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.checkout_api_tg.arn
  }
}

resource "aws_lb_listener" "checkout_api_http" {
  load_balancer_arn = aws_lb.checkout_api_alb.arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type = "redirect"

    redirect {
      port        = "443"
      protocol    = "HTTPS"
      status_code = "HTTP_301"
    }
  }
}

resource "aws_vpc_security_group_ingress_rule" "checkout_api_to_orders_db" {
  security_group_id            = aws_security_group.orders_db.id
  referenced_security_group_id = aws_security_group.checkout_api.id
  from_port                    = 5432
  to_port                      = 5432
  ip_protocol                  = "tcp"
  description                  = "Checkout API to Orders DB"
}

resource "aws_vpc_security_group_ingress_rule" "checkout_api_from_alb" {
  security_group_id            = aws_security_group.checkout_api.id
  referenced_security_group_id = aws_security_group.checkout_api_alb.id
  from_port                    = 8080
  to_port                      = 8080
  ip_protocol                  = "tcp"
  description                  = "Load balancer to Checkout API"
}

resource "aws_iam_role_policy" "checkout_api_access" {
  name = "${var.name_prefix}-checkout-api-access"
  role = aws_iam_role.checkout_api_task.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = [aws_db_instance.orders_db.master_user_secret[0].secret_arn]
      },
    ]
  })
}

resource "aws_iam_role_policy" "billing_service_access" {
  name = "${var.name_prefix}-billing-service-access"
  role = aws_iam_role.billing_service_task.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["sqs:SendMessage"]
        Resource = [aws_sqs_queue.events_queue.arn]
      },
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject"]
        Resource = ["${aws_s3_bucket.receipts_bucket.arn}/*"]
      },
    ]
  })
}

resource "aws_iam_role_policy" "queue_worker_access" {
  name = "${var.name_prefix}-queue-worker-access"
  role = aws_iam_role.queue_worker_task.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:ChangeMessageVisibility", "sqs:GetQueueAttributes"]
        Resource = [aws_sqs_queue.events_queue.arn]
      },
    ]
  })
}

output "events_queue_queue_url" {
  description = "URL of the Events Queue queue."
  value       = aws_sqs_queue.events_queue.url
}

output "receipts_bucket_bucket_name" {
  description = "Name of the Receipts Bucket bucket."
  value       = aws_s3_bucket.receipts_bucket.bucket
}

output "orders_db_database_endpoint" {
  description = "Endpoint of the Orders DB database."
  value       = aws_db_instance.orders_db.endpoint
}

output "orders_db_database_secret_arn" {
  description = "Secret ARN of the Orders DB database."
  value       = aws_db_instance.orders_db.master_user_secret[0].secret_arn
}

output "checkout_api_ecr_repository_url" {
  description = "ECR repository URL for Checkout API."
  value       = aws_ecr_repository.checkout_api.repository_url
}

output "billing_service_ecr_repository_url" {
  description = "ECR repository URL for Billing Service."
  value       = aws_ecr_repository.billing_service.repository_url
}

output "queue_worker_ecr_repository_url" {
  description = "ECR repository URL for Queue Worker."
  value       = aws_ecr_repository.queue_worker.repository_url
}

output "checkout_api_url" {
  description = "Public URL for Checkout API."
  value       = "https://${aws_lb.checkout_api_alb.dns_name}"
}
