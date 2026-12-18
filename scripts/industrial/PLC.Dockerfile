FROM python:3.12-slim
ADD awlsim.tar.gz /opt/
ENV PYTHONPATH=/opt/awlsim-0.78.0 HOME=/tmp PYTHONDONTWRITEBYTECODE=1
RUN python -c "from awlsim.core.main import AwlSim; from awlsim.awlcompiler.tokenizer import AwlParser"
CMD ["python","-u","/controller/plc.py"]
