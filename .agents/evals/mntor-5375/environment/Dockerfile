# MNTOR-5375 at its base, with the agent setup from SETUP_REF on top. .agents/evals/_lib/seal.sh does the work.
# The Node the base commit's own Dockerfile names (node:20.20-alpine), on Debian, which has git and bash.
FROM node:20.20
ARG REPO=mozilla/blurts-server
ARG BASE=eb6032db53246f5cc14ca2cc6b295789f112e20e
ARG SETUP_REF=start-eval-suite
ADD https://raw.githubusercontent.com/${REPO}/${SETUP_REF}/.agents/evals/_lib/seal.sh /opt/eval/seal.sh
RUN bash /opt/eval/seal.sh
WORKDIR /app
