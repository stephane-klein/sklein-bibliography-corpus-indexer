{{- define "sklein-bibliography-corpus-indexer.labels" -}}
app.kubernetes.io/name: sklein-bibliography-corpus-indexer
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{- define "sklein-bibliography-corpus-indexer.rustrakProjectName" -}}
{{- default .Release.Name .Values.rustrak.project.name -}}
{{- end }}

{{- define "sklein-bibliography-corpus-indexer.rustrakProjectSlug" -}}
{{- $name := include "sklein-bibliography-corpus-indexer.rustrakProjectName" . -}}
{{- $slug := trimAll "-" (regexReplaceAll "[^a-z0-9]+" (lower $name) "-") -}}
{{- default $slug .Values.rustrak.project.slug -}}
{{- end }}

{{- define "sklein-bibliography-corpus-indexer.appEnv" -}}
{{- if .Values.secrets.existingSecret }}
envFrom:
  - secretRef:
      name: {{ .Values.secrets.existingSecret }}
{{- end }}
env:
  - name: PORT
    value: {{ .Values.port | quote }}
  {{- if .Values.app.bodySizeLimit }}
  - name: BODY_SIZE_LIMIT
    value: {{ .Values.app.bodySizeLimit | quote }}
  {{- end }}
  {{- if .Values.app.repoUrl }}
  - name: PUBLIC_REPO_URL
    value: {{ .Values.app.repoUrl }}
  {{- end }}
  {{- $origin := .Values.origin }}
  {{- if not $origin }}
    {{- if and .Values.ingress.enabled .Values.ingress.host }}
      {{- $origin = printf "https://%s" .Values.ingress.host }}
    {{- end }}
  {{- end }}
  {{- $addressHeader := .Values.addressHeader }}
  {{- if and (not $addressHeader) .Values.ingress.enabled }}
    {{- $addressHeader = "x-forwarded-for" }}
  {{- end }}
  {{- if $origin }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN
    value: {{ $origin }}
  {{- end }}
  {{- if $addressHeader }}
  - name: ADDRESS_HEADER
    value: {{ $addressHeader }}
  {{- end }}
  - name: SIGNUP_ENABLED
    value: {{ .Values.signup.enabled | quote }}
  - name: LOGIN_CODE_ENABLED
    value: {{ .Values.loginCode.enabled | quote }}
  - name: INVITATIONS_ENABLED
    value: {{ .Values.invitations.enabled | quote }}
  - name: INVITATIONS_MODERATION_ENABLED
    value: {{ .Values.invitationsModeration.enabled | quote }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_WORKER_MODE
{{- if .Values.worker.deployment.enabled }}
    value: ""
{{- else }}
    value: {{ .Values.worker.mode | quote }}
{{- end }}
{{- if .Values.worker.mailConcurrency }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_MAIL_CONCURRENCY
    value: {{ .Values.worker.mailConcurrency | quote }}
{{- end }}
{{- if .Values.worker.importConcurrency }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_IMPORT_CONCURRENCY
    value: {{ .Values.worker.importConcurrency | quote }}
{{- end }}
  {{- if .Values.consent.enabled }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_CONSENT_CONFIG
    value: /etc/sklein-bibliography-corpus-indexer/consent.yaml
  {{- end }}
  {{- if .Values.invitationsModeration.adminEmail }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_EMAIL
    value: {{ .Values.invitationsModeration.adminEmail | quote }}
  {{- end }}
  {{- if .Values.securityContact }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_SECURITY_CONTACT
    value: {{ .Values.securityContact | quote }}
  {{- end }}
  {{- if .Values.publicLaunchDate }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_PUBLIC_LAUNCH_DATE
    value: {{ .Values.publicLaunchDate | quote }}
  {{- end }}
  {{- if .Values.oidc.enabled }}
  - name: AUTHELIA_ISSUER
    value: {{ .Values.oidc.issuer }}
  - name: AUTHELIA_CLIENT_ID
    value: {{ .Values.oidc.clientId }}
  {{- if (not .Values.secrets.existingSecret) }}
  - name: AUTHELIA_CLIENT_SECRET
    value: {{ .Values.oidc.clientSecret }}
  {{- end }}
  {{- end }}
  {{- if and .Values.adminToken (not .Values.secrets.existingSecret) }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_TOKEN
    value: {{ .Values.adminToken }}
  {{- end }}
  {{- if .Values.embedding.provider }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_EMBEDDING_PROVIDER
    value: {{ .Values.embedding.provider }}
  {{- end }}
  {{- if .Values.embedding.model }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_EMBEDDING_MODEL
    value: {{ .Values.embedding.model }}
  {{- end }}
  {{- if .Values.embedding.queryModel }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_EMBEDDING_QUERY_MODEL
    value: {{ .Values.embedding.queryModel }}
  {{- end }}
  {{- if .Values.embedding.dimension }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_EMBEDDING_DIMENSION
    value: {{ .Values.embedding.dimension | quote }}
  {{- end }}
  {{- if .Values.embedding.baseUrl }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_EMBEDDING_BASE_URL
    value: {{ .Values.embedding.baseUrl }}
  {{- end }}
  {{- if and .Values.embedding.apiKey (not .Values.secrets.existingSecret) }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_EMBEDDING_API_KEY
    value: {{ .Values.embedding.apiKey }}
  {{- end }}
  {{- if .Values.llm.provider }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_PROVIDER
    value: {{ .Values.llm.provider }}
  {{- end }}
  {{- if .Values.llm.model }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_MODEL
    value: {{ .Values.llm.model }}
  {{- end }}
  {{- if .Values.llm.reasoningEffort }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_REASONING_EFFORT
    value: {{ .Values.llm.reasoningEffort }}
  {{- end }}
  {{- if .Values.llm.baseUrl }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_BASE_URL
    value: {{ .Values.llm.baseUrl }}
  {{- end }}
  {{- if and .Values.llm.apiKey (not .Values.secrets.existingSecret) }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY
    value: {{ .Values.llm.apiKey }}
  {{- end }}
  {{- if .Values.smtp.host }}
  - name: SMTP_HOST
    value: {{ .Values.smtp.host }}
  - name: SMTP_PORT
    value: {{ .Values.smtp.port | quote }}
  - name: SMTP_SECURE
    value: {{ .Values.smtp.secure | quote }}
  - name: SMTP_USER
    value: {{ .Values.smtp.user }}
  {{- if (not .Values.secrets.existingSecret) }}
  - name: SMTP_PASS
    value: {{ .Values.smtp.pass }}
  {{- end }}
  - name: EMAIL_FROM
    value: {{ .Values.smtp.from }}
  {{- end }}
  {{- if .Values.smtp.testTo }}
  - name: TEST_EMAIL_TO
    value: {{ .Values.smtp.testTo }}
  {{- end }}
  {{- if .Values.rustrak.enabled }}
  - name: PUBLIC_RUSTRAK_DSN
    valueFrom:
      secretKeyRef:
        name: {{ .Release.Name }}-rustrak-dsn
        key: dsn
  - name: PUBLIC_RUSTRAK_ENVIRONMENT
    value: {{ .Values.rustrak.environment | quote }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_RUSTRAK_INGEST_URL
    value: {{ .Values.rustrak.internalUrl | quote }}
  {{- end }}
  {{- if .Values.optimizeForMemorySize }}
  - name: OPTIMIZE_FOR_MEMORY_SIZE
    value: "true"
  {{- end }}
  {{- if .Values.nodeOptions }}
  - name: NODE_OPTIONS
    value: {{ .Values.nodeOptions }}
  {{- end }}
  {{- if .Values.allowInsecureTLS }}
  - name: NODE_TLS_REJECT_UNAUTHORIZED
    value: "0"
  {{- end }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL
    valueFrom:
      secretKeyRef:
        name: {{ .Values.cnpg.clusterName }}-app
        key: uri
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_SCHEMA
    value: {{ .Values.postgresql.schema }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_READONLY_POSTGRES_ROLE
    value: {{ .Values.mcp.readerRole | quote }}
  {{- if not .Values.secrets.existingSecret }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_READONLY_POSTGRES_PASSWORD
    value: {{ .Values.mcp.readerPassword | quote }}
  {{- end }}
  {{- if .Values.rustfs.enabled }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ENDPOINT
    value: "http://{{ .Release.Name }}-rustfs:9000"
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_REGION
    value: us-east-1
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_BUCKET
    value: {{ .Values.rustfs.bucket | quote }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_PAGES_BUCKET
    value: {{ .Values.rustfs.pagesBucket | quote }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_IMPORTS_BUCKET
    value: {{ .Values.rustfs.importsBucket | quote }}
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ACCESS_KEY
    valueFrom:
      secretKeyRef:
        name: {{ .Values.rustfs.existingSecret | default (printf "%s-rustfs" .Release.Name) }}
        key: RUSTFS_ACCESS_KEY
  - name: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_SECRET_KEY
    valueFrom:
      secretKeyRef:
        name: {{ .Values.rustfs.existingSecret | default (printf "%s-rustfs" .Release.Name) }}
        key: RUSTFS_SECRET_KEY
  {{- end }}
{{- end }}
