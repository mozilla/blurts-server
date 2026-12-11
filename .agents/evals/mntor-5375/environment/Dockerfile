# MNTOR-5375 at its base, with the agent setup from SETUP_REF on top. .agents/evals/_lib/seal.sh does the work.
# The Node the base commit's own Dockerfile names (node:20.20-alpine), on Debian, which has git and bash.
FROM node:20.20
ARG REPO=mozilla/blurts-server
ARG BASE=eb6032db53246f5cc14ca2cc6b295789f112e20e
ARG SETUP_REF=eval-redis-lesson
# A git source, not a raw URL: BuildKit resolves SETUP_REF to its commit on every build and caches
# by that commit, so a push to SETUP_REF rebuilds the seal step below.
ADD https://github.com/${REPO}.git#${SETUP_REF}:.agents/evals/_lib /opt/eval/lib
RUN bash /opt/eval/lib/seal.sh
WORKDIR /app
