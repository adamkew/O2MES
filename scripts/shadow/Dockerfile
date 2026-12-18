FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016
RUN pip install --no-cache-dir --only-binary=:all: openpyxl==3.1.5 et-xmlfile==2.0.0 PyYAML==6.0.3 numpy==2.4.2
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/plant/src:/plant
WORKDIR /plant
COPY *.py /driver/
